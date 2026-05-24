const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const chalk = require('chalk');

const { getSnapshotDir, getLatestSnapshot } = require('./manager');
const { execSync } = require('child_process');

const SNAPSHOT_DIR_NAME = '.checkpoint';
const SNAPSHOT_FILE_NAME = 'snapshot.json';

async function restore(options = {}) {
  const projectRoot = process.cwd();
  let snapshotFile;

  if (options.name) {
    // Try team first, then global
    const teamFile = path.join(getSnapshotDir(projectRoot, true), `${options.name}.json`);
    const globalFile = path.join(getSnapshotDir(projectRoot, false), `${options.name}.json`);
    snapshotFile = fs.existsSync(teamFile) ? teamFile : globalFile;
  } else {
    snapshotFile = getLatestSnapshot(projectRoot);
  }

  if (!snapshotFile || !fs.existsSync(snapshotFile)) {
    throw new Error(`No snapshot found. Run "checkpoint lock" first.`);
  }

  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  const platform = os.platform();

  console.log(chalk.gray(`Found snapshot from ${snapshot.timestamp}`));

  // Git Integration
  if (snapshot.git && snapshot.git.branch) {
    let currentBranch;
    try {
      currentBranch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
    } catch (e) {}

    if (currentBranch && currentBranch !== snapshot.git.branch) {
      console.log(chalk.yellow(`⚠️ Snapshot belongs to branch "${snapshot.git.branch}", but you are on "${currentBranch}".`));
      // In a real CLI, we might use readline to ask the user, 
      // but for this implementation we'll just log the warning.
    }
  }

  // OS Metadata Warning
  if (snapshot.os) {
    if (snapshot.os.nodeVersion !== process.version) {
      console.log(chalk.yellow(`⚠️ Node version mismatch: Snapshot used ${snapshot.os.nodeVersion}, you have ${process.version}`));
    }
  }

  // Filter processes by tier
  const tier0 = snapshot.processes.filter(p => (p.tier || 0) === 0 && options.infra !== false);
  const tier1 = snapshot.processes.filter(p => (p.tier || 0) === 1 && options.backend !== false);
  const tier2 = snapshot.processes.filter(p => (p.tier || 0) === 2 && options.frontend !== false);

  // Restore Tier 0 (Infra) - Sequential with health checks
  for (const proc of tier0) {
    console.log(chalk.yellow(`🚀 [Tier 0] Relaunching: ${proc.command}`));
    launchInNewTerminal(proc.command, proc.cwd, platform);
    if (proc.ports && proc.ports.length > 0) {
      await waitForPorts(proc.ports, 5000);
    } else {
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  // Restore Tier 1 & 2 (Backend & Frontend) - Parallel
  console.log(chalk.blue('🚀 Relaunching Tiers 1 & 2 in parallel...'));
  [...tier1, ...tier2].forEach(proc => {
    console.log(chalk.yellow(`🚀 [Tier ${proc.tier}] Relaunching: ${proc.command}`));
    launchInNewTerminal(proc.command, proc.cwd, platform);
  });

  // Restore terminals
  if (options.terminals !== false) {
    for (const term of snapshot.terminals) {
      console.log(chalk.yellow(`📂 Opening terminal at: ${term.cwd}`));
      launchInNewTerminal('', term.cwd, platform);
    }
  }

  // Restore Browser Tabs
  if (options.browser !== false && snapshot.browserTabs && snapshot.browserTabs.length > 0) {
    console.log(chalk.blue(`🌐 Restoring ${snapshot.browserTabs.length} browser tabs...`));
    for (const tab of snapshot.browserTabs) {
      openUrl(tab.url, platform);
    }
  }

  // Run plugin restorers
  const { loadConfig } = require('./config');
  const config = loadConfig(projectRoot);
  if (config.plugins && config.plugins.restorers) {
    for (const pluginPath of config.plugins.restorers) {
      try {
        const restorerPlugin = require(pluginPath);
        if (typeof restorerPlugin === 'function') {
          await restorerPlugin(snapshot, options);
        }
      } catch (e) {
        console.error(`Error running restorer plugin ${pluginPath}:`, e.message);
      }
    }
  }
}

async function waitForPorts(ports, timeoutMs) {
  const start = Date.now();
  const net = require('net');
  
  const checkPort = (port) => new Promise(resolve => {
    const socket = new net.Socket();
    const timeout = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 500);

    socket.on('connect', () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(true);
    });

    socket.on('error', () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(false);
    });

    socket.connect(port, '127.0.0.1');
  });

  for (const port of ports) {
    while (Date.now() - start < timeoutMs) {
      if (await checkPort(port)) break;
      await new Promise(r => setTimeout(r, 500));
    }
  }
}

function launchInNewTerminal(command, cwd, platform) {
  try {
    const fullCommand = command ? command : '';
    
    if (platform === 'darwin') {
      const appleScript = `
        tell application "Terminal"
          do script "cd '${cwd}'${fullCommand ? ' && ' + fullCommand : ''}"
        end tell
      `;
      exec(`osascript -e "${appleScript.replace(/"/g, '\\"')}"`);
    } else if (platform === 'linux') {
      const shellCmd = fullCommand ? ` && ${fullCommand}` : '';
      const cmd = `gnome-terminal -- bash -c "cd '${cwd}'${shellCmd}; exec bash"`;
      exec(cmd, (err) => {
        if (err) {
          exec(`xterm -e "cd '${cwd}'${shellCmd}; bash"`);
        }
      });
    } else if (platform === 'win32') {
      const shellCmd = fullCommand ? `; ${fullCommand}` : '';
      const cmd = `start powershell -NoExit -Command "Set-Location '${cwd.replace(/'/g, "''")}'${shellCmd}"`;
      exec(cmd);
    }
  } catch (err) {
    console.error(`Failed to launch terminal: ${err.message}`);
  }
}

function openUrl(url, platform) {
  try {
    if (platform === 'darwin') {
      exec(`open "${url}"`);
    } else if (platform === 'linux') {
      exec(`xdg-open "${url}"`);
    } else if (platform === 'win32') {
      exec(`start "${url}"`);
    }
  } catch (err) {}
}

module.exports = { restore };
