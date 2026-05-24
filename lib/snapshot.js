const fs = require('fs');
const path = require('path');
const os = require('os');
const { detectProcesses, isShellProcess, getCwd, getTier, isDevProcess } = require('./process-detector');
const { loadConfig } = require('./config');
const { execSync } = require('child_process');
const { getSnapshotDir } = require('./manager');

const SNAPSHOT_DIR_NAME = '.checkpoint';
const SNAPSHOT_FILE_NAME = 'snapshot.json';

async function lock(options = {}) {
  const projectRoot = process.cwd();
  const config = loadConfig(projectRoot);
  const snapshotName = options.name || 'default';
  const isTeam = options.team || false;
  const snapshotDir = getSnapshotDir(projectRoot, isTeam);
  const snapshotFile = path.join(snapshotDir, `${snapshotName}.json`);

  const processes = await detectProcesses();
  const platform = os.platform();
  const terminals = [];

  // Capture Git metadata
  let gitBranch = null;
  let gitStatus = null;
  try {
    gitBranch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
    gitStatus = execSync('git status --porcelain').toString().trim();
  } catch (e) {}

  // Detect shell processes for terminal restoration
  try {
    let psData = [];
    if (platform === 'darwin' || platform === 'linux') {
      const psOutput = execSync('ps -axo pid,ppid,command').toString();
      psData = psOutput.split('\n').slice(1).map(line => {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
        return match ? { pid: match[1], ppid: match[2], command: match[3] } : null;
      }).filter(Boolean);
    } else if (platform === 'win32') {
      const output = execSync('powershell "Get-WmiObject Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json"').toString();
      psData = JSON.parse(output).map(p => ({ 
        pid: p.ProcessId.toString(), 
        ppid: p.ParentProcessId.toString(), 
        command: p.CommandLine 
      }));
    }

    for (const proc of psData) {
      if (proc.command && isShellProcess(proc.command)) {
        const detectedCwd = getCwd(proc.pid, platform);
        const cwd = detectedCwd || projectRoot;
        if (cwd.toLowerCase().startsWith(projectRoot.toLowerCase())) {
          if (!terminals.find(t => t.cwd === cwd)) {
            terminals.push({ 
              cwd, 
              shell: proc.command,
              isDefaultCwd: !detectedCwd && platform === 'win32'
            });
          }
        }
      }
    }
  } catch (err) {
    terminals.push({
      cwd: projectRoot,
      shell: process.env.SHELL || (platform === 'win32' ? 'powershell' : 'bash')
    });
  }

  const projectProcs = new Set();
  const projectName = path.basename(projectRoot);
  
  processes.forEach(p => {
    const cwd = p.cwd || '';
    const cmd = p.command || '';
    const cmdLower = cmd.toLowerCase();
    
    const matchesPath = (cwd && cwd.toLowerCase().startsWith(projectRoot.toLowerCase())) || 
                        cmdLower.includes(projectRoot.toLowerCase()) || 
                        cmdLower.includes(projectName.toLowerCase());
                        
    const isKnownTool = cmdLower.includes('next') || cmdLower.includes('npm') || cmdLower.includes('node');

    if (matchesPath || isKnownTool) {
      projectProcs.add(p.pid);
    }
  });

  let changed = true;
  while (changed) {
    changed = false;
    processes.forEach(p => {
      if (!projectProcs.has(p.pid)) {
        const hasProjectChild = processes.some(child => child.ppid === p.pid && projectProcs.has(child.pid));
        if (hasProjectChild) {
          projectProcs.add(p.pid);
          changed = true;
        }
      }
    });
  }

  const filteredProcesses = processes.filter(p => {
    if (!projectProcs.has(p.pid)) return false;
    if (isShellProcess(p.command)) return false;
    if (!isDevProcess(p.command, config)) return false;

    let temp = p;
    while (temp.ppid) {
      const parent = processes.find(proc => proc.pid === temp.ppid);
      if (!parent) break;
      
      if (projectProcs.has(parent.pid) && isDevProcess(parent.command, config) && !isShellProcess(parent.command)) {
        return false;
      }
      temp = parent;
    }

    return true;
  }).map(p => {
    let bestCwd = projectRoot;
    if (p.cwd && p.cwd.toLowerCase().startsWith(projectRoot.toLowerCase())) {
      bestCwd = p.cwd;
    }
    
    return {
      command: p.command,
      cwd: bestCwd,
      tier: getTier(p.command, config),
      env: p.env,
      ports: p.ports
    };
  });

  const snapshot = {
    timestamp: new Date().toISOString(),
    projectRoot: projectRoot,
    platform: platform,
    os: {
      release: os.release(),
      arch: os.arch(),
      nodeVersion: process.version
    },
    git: {
      branch: gitBranch,
      status: gitStatus
    },
    processes: filteredProcesses,
    terminals: terminals.filter(t => {
      if (platform === 'win32' && t.isDefaultCwd) {
        return terminals.length === 1;
      }
      return true;
    }),
    browserTabs: require('./server').getBrowserState().tabs || []
  };

  fs.writeFileSync(snapshotFile, JSON.stringify(snapshot, null, 2));

  // Run auto-cleanup
  const { cleanupSnapshots } = require('./manager');
  cleanupSnapshots(projectRoot, isTeam);

  // Only update VS Code integration if we actually found processes
  if (snapshot.processes.length > 0) {
    try {
      const vscodeDir = path.join(projectRoot, '.vscode');
      const tasksFile = path.join(vscodeDir, 'tasks.json');
      if (!fs.existsSync(vscodeDir)) fs.mkdirSync(vscodeDir);

      let tasksConfig = { version: "2.0.0", tasks: [] };
      if (fs.existsSync(tasksFile)) {
        try { tasksConfig = JSON.parse(fs.readFileSync(tasksFile, 'utf8')); } catch (e) {}
      }

      const checkpointTasks = snapshot.processes.map((p, i) => ({
        label: `Checkpoint: ${p.command.split(' ').slice(0, 2).join(' ')} (${i})`,
        type: "shell",
        command: p.command,
        options: { cwd: p.cwd },
        presentation: { 
          reveal: "always",
          panel: "new",
          showReuseMessage: false,
          clear: true,
          group: `checkpoint-${i}`
        },
        problemMatcher: []
      }));

      const masterTask = {
        label: "Checkpoint: Restore Everything",
        dependsOn: checkpointTasks.map(t => t.label),
        dependsOrder: "parallel",
        runOptions: { runOn: "folderOpen" },
        presentation: { reveal: "silent", panel: "new" },
        problemMatcher: []
      };

      tasksConfig.tasks = [
        ...tasksConfig.tasks.filter(t => !t.label || !t.label.startsWith('Checkpoint:')),
        masterTask,
        ...checkpointTasks
      ];

      fs.writeFileSync(tasksFile, JSON.stringify(tasksConfig, null, 2));
      console.log('  ✨ VS Code integration updated.');
    } catch (err) {}
  } else {
    // If no processes, clean up existing checkpoint tasks to avoid VS Code errors
    try {
      const tasksFile = path.join(projectRoot, '.vscode', 'tasks.json');
      if (fs.existsSync(tasksFile)) {
        let tasksConfig = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
        tasksConfig.tasks = tasksConfig.tasks.filter(t => !t.label || !t.label.startsWith('Checkpoint:'));
        fs.writeFileSync(tasksFile, JSON.stringify(tasksConfig, null, 2));
      }
    } catch (e) {}
  }

  return snapshot;
}

module.exports = { lock };
