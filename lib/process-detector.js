const { execSync } = require('child_process');
const path = require('path');
const os = require('os');

const { loadConfig } = require('./config');

/**
 * Detects active development processes.
 * Filters for common dev tools and servers.
 */
async function detectProcesses() {
  const platform = os.platform();
  const projectRoot = process.cwd();
  const config = loadConfig(projectRoot);
  const processes = [];

  try {
    if (platform === 'darwin' || platform === 'linux') {
      const psOutput = execSync('ps -axo pid,ppid,command').toString();
      const lines = psOutput.split('\n').slice(1);

      // Get ports map
      const portsMap = getPortsMap(platform);

      for (const line of lines) {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
        if (!match) continue;

        const pid = match[1];
        const ppid = match[2];
        const command = match[3];

        if (pid === process.pid.toString()) continue;

        if (isDevProcess(command, config, projectRoot) || isShellProcess(command)) {
          const cwd = getCwd(pid, platform);
          processes.push({ 
            pid, 
            ppid, 
            command, 
            cwd, 
            ports: portsMap[pid] || []
          });
        }
      }
    } else if (platform === 'win32') {
      const output = execSync('powershell "Get-WmiObject Win32_Process | Select-Object ProcessId, ParentProcessId, ExecutablePath, CommandLine | ConvertTo-Json"').toString();
      if (!output || output.trim() === '') return [];
      
      let psData = JSON.parse(output);
      if (!Array.isArray(psData)) psData = [psData];

      // Get ports map for Windows
      const portsMap = getPortsMap(platform);

      for (const proc of psData) {
        if (!proc || !proc.CommandLine) continue;
        
        if (isDevProcess(proc.CommandLine, config, projectRoot) || isShellProcess(proc.CommandLine)) {
          if (proc.CommandLine.includes('Get-WmiObject')) continue;

          const pid = proc.ProcessId.toString();
          if (pid === process.pid.toString()) continue;

          processes.push({
            pid: pid,
            ppid: proc.ParentProcessId.toString(),
            command: proc.CommandLine,
            cwd: null, // Windows CWD is still tricky without native extensions
            ports: portsMap[pid] || []
          });
        }
      }
    }
  } catch (err) {
    console.error('Error detecting processes:', err.message);
  }

  // Run plugin detectors
  if (config.plugins && config.plugins.detectors) {
    for (const pluginPath of config.plugins.detectors) {
      try {
        const detector = require(pluginPath);
        if (typeof detector === 'function') {
          const extraProcs = await detector(processes, config);
          if (Array.isArray(extraProcs)) {
            processes.push(...extraProcs);
          }
        }
      } catch (e) {
        console.error(`Error running detector plugin ${pluginPath}:`, e.message);
      }
    }
  }

  return processes;
}

function getPortsMap(platform) {
  const map = {};
  try {
    if (platform === 'darwin' || platform === 'linux') {
      const output = execSync('lsof -i -P -n -sTCP:LISTEN').toString();
      output.split('\n').slice(1).forEach(line => {
        const parts = line.trim().split(/\s+/);
        if (parts.length > 1) {
          const pid = parts[1];
          const portMatch = parts[8].match(/:(\d+)$/);
          if (portMatch) {
            if (!map[pid]) map[pid] = [];
            map[pid].push(parseInt(portMatch[1]));
          }
        }
      });
    } else if (platform === 'win32') {
      const output = execSync('powershell "Get-NetTCPConnection -State Listen | Select-Object OwningProcess, LocalPort | ConvertTo-Json"').toString();
      let data = JSON.parse(output);
      if (!Array.isArray(data)) data = [data];
      data.forEach(item => {
        const pid = item.OwningProcess.toString();
        if (!map[pid]) map[pid] = [];
        map[pid].push(item.LocalPort);
      });
    }
  } catch (e) {}
  return map;
}

function isDevProcess(command, config = { ignorePatterns: [] }, projectRoot = process.cwd()) {
  const cmdLower = command.toLowerCase();
  const rootLower = projectRoot.toLowerCase();
  
  // 1. Mandatory Ignores (System/Recursive safety)
  // We are being very aggressive here to eliminate noise like "Microsoft" (generic Windows service host names)
  const mandatoryIgnores = [
    'conhost.exe', 
    'taskhostw.exe',
    'OpenConsole.exe',
    'System32',
    'SysWOW64',
    'WindowsApps',
    'svchost.exe',
    'runtimebroker.exe',
    'explorer.exe',
    'searchhost.exe',
    'shellexperiencehost.exe',
    'startmenuexperiencehost.exe',
    'microsoft.servicehub.controller.exe',
    'ctfmon.exe',
    'lsass.exe',
    'services.exe',
    'wininit.exe',
    'winlogon.exe'
  ];
  if (mandatoryIgnores.some(pattern => cmdLower.includes(pattern.toLowerCase()))) return false;

  // 2. Project Context Check (Highest Signal)
  // If the command itself contains the project path, it's 100% a project-specific process
  const isInsideProject = cmdLower.includes(rootLower);

  // 3. Dev Tool Identity Check
  // These are keywords that suggest a persistent dev process. 
  // We pair these with a check to ensure they aren't just global OS binaries.
  const reconstructionKeywords = [
    'node', 'npm', 'yarn', 'pnpm', 'vite', 'next', 'python', 'ruby', 'java',
    'docker', 'postgres', 'redis', 'mongo', 'mysql', 'nodemon', 'builder', 
    'worker', 'uvicorn', 'flask', 'django', 'rails', 'gemini', 'checkpoint'
  ];

  const isDevTool = reconstructionKeywords.some(kw => {
    // Ensure the keyword is either the command name or a specific argument
    const regex = new RegExp(`(^|\\\\|\\/| )${kw}(\\.exe)?( |$)`, 'i');
    return regex.test(cmdLower);
  });

  // Capture only if:
  // A: It's explicitly in the project folder
  // B: It's a recognized dev tool that's NOT a system binary
  if (isInsideProject) return true;
  if (isDevTool && !cmdLower.includes('c:\\windows\\')) return true;

  return false;
}
  function getTier(command, config = { tierOverrides: {} }) {
  const cmdLower = command.toLowerCase();
  
  // Check for user overrides first
  if (config.tierOverrides) {
    for (const [pattern, tier] of Object.entries(config.tierOverrides)) {
      if (cmdLower.includes(pattern.toLowerCase())) return tier;
    }
  }

  const infra = ['docker', 'postgres', 'redis', 'mongodb', 'mysql'];
  const frontend = ['vite', 'next', 'react-scripts', 'vue-cli', 'webpack', 'parcel'];
  
  if (infra.some(kw => cmdLower.includes(kw))) return 0; // Tier 0: Infra
  if (frontend.some(kw => cmdLower.includes(kw))) return 2; // Tier 2: Frontend
  
  return 1; // Tier 1: Backend/Other (Default)
}

function isShellProcess(command) {
  const shells = ['bash', 'zsh', 'fish', 'powershell.exe', 'pwsh.exe', 'cmd.exe'];
  const cmdLower = command.toLowerCase();
  
  // Check if the command itself is just the shell (not running a sub-command)
  return shells.some(shell => {
    const isExact = cmdLower === shell || cmdLower.endsWith('\\' + shell) || cmdLower.endsWith('/' + shell);
    
    // For Windows cmd.exe, check for /c or /k
    if (shell === 'cmd.exe' && (cmdLower.includes(' /c ') || cmdLower.includes(' /k '))) return false;
    
    // For other shells, check for -c or -command
    if (cmdLower.includes(' -c ') || cmdLower.includes(' -command ')) return false;

    // Avoid matching shells that are actually just part of a larger command string (like in gemini-cli)
    if (cmdLower.includes('gemini') || cmdLower.includes('checkpoint')) return false;

    return isExact || (cmdLower.includes(shell) && !cmdLower.includes(' /c ') && !cmdLower.includes(' -c '));
  });
}

function getCwd(pid, platform) {
  try {
    if (platform === 'linux') {
      return execSync(`readlink -f /proc/${pid}/cwd`).toString().trim();
    } else if (platform === 'darwin') {
      const output = execSync(`lsof -p ${pid} -a -d cwd -Fn`).toString();
      const match = output.match(/n(.+)$/m);
      return match ? match[1] : process.cwd();
    }
    // Windows CWD detection for other processes is limited without native extensions
  } catch (e) {
    return null;
  }
  return null;
}

function getFriendlyName(command) {
  const cmdLower = command.toLowerCase();
  
  if (cmdLower.includes('next dev')) return 'Next.js Dev Server';
  if (cmdLower.includes('vite')) return 'Vite Dev Server';
  if (cmdLower.includes('npm run')) {
    const match = command.match(/npm run (\S+)/i);
    return match ? `npm run ${match[1]}` : 'npm script';
  }
  if (cmdLower.includes('nodemon')) return 'Nodemon Watcher';
  if (cmdLower.includes('docker-compose')) return 'Docker Compose';
  if (cmdLower.includes('postgres')) return 'PostgreSQL';
  if (cmdLower.includes('redis')) return 'Redis';
  if (cmdLower.includes('python') && cmdLower.includes('manage.py')) return 'Django Server';
  if (cmdLower.includes('gemini.js') || cmdLower.includes('gemini-cli')) return 'Gemini CLI';
  if (cmdLower.includes('checkpoint.js') || cmdLower.includes('checkpoint-dev')) return 'Checkpoint Tool';
  
  // Fallback: clean up the command for display
  const basename = path.basename(command.split(' ')[0]).replace(/"/g, '');
  return basename;
}

module.exports = { detectProcesses, isShellProcess, getCwd, getTier, getFriendlyName, isDevProcess };
