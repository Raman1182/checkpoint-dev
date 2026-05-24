const fs = require('fs');
const path = require('path');
const os = require('os');
const chalk = require('chalk');

const SNAPSHOT_DIR_NAME = '.checkpoint';
const SNAPSHOTS_SUBDIR = 'snapshots';

function getSnapshotDir(projectRoot, team = false) {
  let baseDir;
  if (team) {
    baseDir = path.join(projectRoot, SNAPSHOT_DIR_NAME);
  } else {
    baseDir = path.join(os.homedir(), SNAPSHOT_DIR_NAME);
  }
  
  const dir = path.join(baseDir, SNAPSHOTS_SUBDIR);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function listSnapshots(team = false) {
  const projectRoot = process.cwd();
  const snapshotDir = getSnapshotDir(projectRoot, team);
  if (!fs.existsSync(snapshotDir)) return [];
  
  const files = fs.readdirSync(snapshotDir).filter(f => f.endsWith('.json'));
  
  if (files.length === 0) {
    console.log(chalk.yellow('No snapshots found.'));
    return [];
  }

  console.log(chalk.blue(`Available Snapshots (${team ? 'Team' : 'Global'}):`));
  files.forEach(f => {
    const name = f.replace('.json', '');
    const stats = fs.statSync(path.join(snapshotDir, f));
    console.log(`- ${chalk.green(name)} ${chalk.gray('(' + stats.mtime.toLocaleString() + ')')}`);
  });
  
  return files;
}

function deleteSnapshot(name, team = false) {
  const projectRoot = process.cwd();
  const file = path.join(getSnapshotDir(projectRoot, team), `${name}.json`);
  
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    console.log(chalk.green(`Deleted snapshot: ${name}`));
  } else {
    console.log(chalk.red(`Snapshot not found: ${name}`));
  }
}

function renameSnapshot(oldName, newName, team = false) {
  const projectRoot = process.cwd();
  const oldFile = path.join(getSnapshotDir(projectRoot, team), `${oldName}.json`);
  const newFile = path.join(getSnapshotDir(projectRoot, team), `${newName}.json`);
  
  if (fs.existsSync(oldFile)) {
    fs.renameSync(oldFile, newFile);
    console.log(chalk.green(`Renamed snapshot ${oldName} to ${newName}`));
  } else {
    console.log(chalk.red(`Snapshot not found: ${oldName}`));
  }
}

function getLatestSnapshot(projectRoot) {
  // Check team first, then global
  const teamDir = getSnapshotDir(projectRoot, true);
  const globalDir = getSnapshotDir(projectRoot, false);
  
  const getAllSnapshots = (dir) => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => ({ name: f, path: path.join(dir, f), time: fs.statSync(path.join(dir, f)).mtime.getTime() }));
  };

  const snapshots = [...getAllSnapshots(teamDir), ...getAllSnapshots(globalDir)]
    .sort((a, b) => b.time - a.time);
    
  return snapshots.length > 0 ? snapshots[0].path : null;
}

function cleanupSnapshots(projectRoot, team = false, maxSnapshots = 10) {
  const dir = getSnapshotDir(projectRoot, team);
  if (!fs.existsSync(dir)) return;

  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => ({ name: f, path: path.join(dir, f), time: fs.statSync(path.join(dir, f)).mtime.getTime() }))
    .sort((a, b) => b.time - a.time);

  if (files.length > maxSnapshots) {
    const toDelete = files.slice(maxSnapshots);
    toDelete.forEach(f => {
      fs.unlinkSync(f.path);
      console.log(chalk.gray(`Auto-cleaned old snapshot: ${f.name}`));
    });
  }
}

async function diffWorkspaces(snapshotName) {
  const projectRoot = process.cwd();
  const { detectProcesses, getFriendlyName, isShellProcess, isDevProcess } = require('./process-detector');
  const { loadConfig } = require('./config');
  const config = loadConfig(projectRoot);

  let snapshotFile;
  if (snapshotName) {
    const teamFile = path.join(getSnapshotDir(projectRoot, true), `${snapshotName}.json`);
    const globalFile = path.join(getSnapshotDir(projectRoot, false), `${snapshotName}.json`);
    snapshotFile = fs.existsSync(teamFile) ? teamFile : globalFile;
  } else {
    snapshotFile = getLatestSnapshot(projectRoot);
  }

  if (!snapshotFile || !fs.existsSync(snapshotFile)) {
    throw new Error('Snapshot not found for comparison.');
  }

  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  const currentProcesses = await detectProcesses();
  
  // Filter current processes to match snapshot logic
  const filteredCurrent = currentProcesses.filter(p => {
    if (isShellProcess(p.command)) return false;
    return isDevProcess(p.command, config);
  });

  console.log(chalk.bold(`\nDiffing current workspace vs [${path.basename(snapshotFile, '.json')}]`));
  
  // Compare Processes
  const snapshotCmds = snapshot.processes.map(p => p.command);
  const currentCmds = filteredCurrent.map(p => p.command);

  const added = currentCmds.filter(cmd => !snapshotCmds.includes(cmd));
  const removed = snapshotCmds.filter(cmd => !currentCmds.includes(cmd));

  if (added.length === 0 && removed.length === 0) {
    console.log(chalk.green('✅ Processes match perfectly.'));
  } else {
    added.forEach(cmd => console.log(chalk.green(`+ ${getFriendlyName(cmd)}`)));
    removed.forEach(cmd => console.log(chalk.red(`- ${getFriendlyName(cmd)}`)));
  }

  // Compare Git
  let currentBranch;
  try {
    const { execSync } = require('child_process');
    currentBranch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
  } catch (e) {}

  if (snapshot.git && snapshot.git.branch) {
    if (currentBranch !== snapshot.git.branch) {
      console.log(chalk.yellow(`\nGit Branch: ${snapshot.git.branch} -> ${currentBranch}`));
    }
  }

  console.log('');
}

function listTimeTravel() {
  const projectRoot = process.cwd();
  const teamDir = getSnapshotDir(projectRoot, true);
  const globalDir = getSnapshotDir(projectRoot, false);
  
  const getAllSnapshots = (dir, type) => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => ({ name: f.replace('.json', ''), type, time: fs.statSync(path.join(dir, f)).mtime }));
  };

  const snapshots = [...getAllSnapshots(teamDir, 'Team'), ...getAllSnapshots(globalDir, 'Global')]
    .sort((a, b) => b.time - a.time);
    
  if (snapshots.length === 0) {
    console.log(chalk.yellow('No snapshots found for time travel.'));
    return;
  }

  console.log(chalk.bold.cyan('\n🕒 Time Travel: Available Snapshots'));
  snapshots.forEach((s, i) => {
    console.log(`${chalk.gray(`[${i}]`)} ${chalk.green(s.name)} ${chalk.gray(`(${s.type}, ${s.time.toLocaleString()})`)}`);
  });
  console.log(chalk.blue('\nRun "checkpoint restore -n <name>" to jump back.'));
}

module.exports = { 
  getSnapshotDir, 
  listSnapshots, 
  deleteSnapshot, 
  renameSnapshot,
  getLatestSnapshot,
  cleanupSnapshots,
  diffWorkspaces,
  listTimeTravel
};
