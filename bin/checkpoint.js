#!/usr/bin/env node

const { program } = require('commander');
const { lock } = require('../lib/snapshot');
const { restore } = require('../lib/restorer');
const { listSnapshots, deleteSnapshot, renameSnapshot } = require('../lib/manager');
const chalk = require('chalk');
const ora = require('ora');

program
  .name('checkpoint')
  .description('Developer workspace continuity engine')
  .version('1.0.0');

program
  .command('lock')
  .description('Snapshot the current dev workspace')
  .option('-n, --name <name>', 'Name the snapshot', 'default')
  .option('-t, --team', 'Save to project directory (shareable)', false)
  .action(async (options) => {
    const spinner = ora(`Taking a snapshot [${options.name}] of your workspace...`).start();
    try {
      await lock(options);
      spinner.succeed(chalk.green('Workspace locked successfully!'));
    } catch (error) {
      spinner.fail(chalk.red('Error locking workspace: ' + error.message));
      process.exit(1);
    }
  });

program
  .command('restore')
  .description('Rebuild the workspace automatically')
  .option('-n, --name <name>', 'Restore a specific snapshot')
  .option('--no-infra', 'Skip Tier 0 (Docker, DBs, etc.)')
  .option('--no-backend', 'Skip Tier 1 (APIs, Servers, etc.)')
  .option('--no-frontend', 'Skip Tier 2 (Vite, Next, etc.)')
  .option('--no-terminals', 'Do not open terminal windows')
  .action(async (options) => {
    const spinner = ora('Restoring your workspace...').start();
    try {
      await restore(options);
      spinner.succeed(chalk.green('Workspace restored successfully!'));
    } catch (error) {
      spinner.fail(chalk.red('Error restoring workspace: ' + error.message));
      process.exit(1);
    }
  });

program
  .command('status')
  .description('Show currently detected processes, tabs, and workspace state')
  .action(async () => {
    const spinner = ora('Detecting workspace state...').start();
    const { detectProcesses, getTier, getFriendlyName, isShellProcess, isDevProcess } = require('../lib/process-detector');
    const { loadConfig } = require('../lib/config');
    const { getLatestSnapshot } = require('../lib/manager');
    const { getBrowserState } = require('../lib/server');
    const path = require('path');
    const fs = require('fs');
    const { execSync } = require('child_process');

    const projectRoot = process.cwd();
    const projectName = path.basename(projectRoot);
    const config = loadConfig(projectRoot);
    const processes = await detectProcesses();
    
    // Filter to show only relevant project processes in status
    const projectProcs = processes.filter(p => {
      if (isShellProcess(p.command)) return false;
      if (!isDevProcess(p.command, config, projectRoot)) return false;
      
      const cmdLower = p.command.toLowerCase();
      const containsPath = cmdLower.includes(projectRoot.toLowerCase()) || cmdLower.includes(projectName.toLowerCase());
      const isKnownTool = cmdLower.includes('next') || cmdLower.includes('npm') || cmdLower.includes('node');
      
      return containsPath || isKnownTool;
    });

    spinner.stop();

    console.log(`\n${chalk.bold.cyan('--- Checkpoint Workspace Status ---')}`);
    console.log(`${chalk.bold('Project:')} ${projectName} ${chalk.gray(`(${projectRoot})`)}`);

    // Git Status
    try {
      const branch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
      console.log(`${chalk.bold('Git:')} ${chalk.yellow(branch)}`);
    } catch (e) {
      console.log(`${chalk.bold('Git:')} ${chalk.gray('Not a repository')}`);
    }

    // Processes
    console.log(`\n${chalk.bold.blue('📦 Active Processes:')}`);
    if (projectProcs.length === 0) {
      console.log(chalk.gray('  No active dev processes detected.'));
    } else {
      projectProcs.forEach(p => {
        const tier = getTier(p.command, config);
        const name = getFriendlyName(p.command);
        const ports = p.ports && p.ports.length > 0 ? chalk.gray(` [Ports: ${p.ports.join(', ')}]`) : '';
        console.log(`  ${chalk.green('✓')} ${chalk.bold(name)}${ports} ${chalk.gray(`(Tier ${tier}, PID ${p.pid})`)}`);
      });
    }

    // Browser Tabs
    const browserState = getBrowserState();
    console.log(`\n${chalk.bold.blue('🌐 Synced Browser Tabs:')}`);
    if (!browserState.tabs || browserState.tabs.length === 0) {
      console.log(chalk.gray('  No tabs synced. Ensure "checkpoint sync-server" is running and extension is active.'));
    } else {
      browserState.tabs.forEach(tab => {
        console.log(`  ${chalk.green('🌐')} ${tab.title} ${chalk.gray(`(${tab.url})`)}`);
      });
    }

    // Last Snapshot
    const latestFile = getLatestSnapshot(projectRoot);
    if (latestFile && fs.existsSync(latestFile)) {
      const stats = fs.statSync(latestFile);
      const name = path.basename(latestFile, '.json');
      console.log(`\n${chalk.bold.blue('🕒 Latest Snapshot:')} ${chalk.green(name)} ${chalk.gray(`(${stats.mtime.toLocaleString()})`)}`);
    } else {
      console.log(`\n${chalk.gray('No snapshots taken yet.')}`);
    }
    console.log(chalk.bold.cyan('-----------------------------------\n'));
  });

program
  .command('list')
  .description('List all available snapshots')
  .option('-t, --team', 'List team snapshots', false)
  .action((options) => {
    listSnapshots(options.team);
  });

program
  .command('delete <name>')
  .description('Delete a snapshot')
  .option('-t, --team', 'Delete from team snapshots', false)
  .action((name, options) => {
    deleteSnapshot(name, options.team);
  });

program
  .command('rename <oldName> <newName>')
  .description('Rename a snapshot')
  .option('-t, --team', 'Rename in team snapshots', false)
  .action((oldName, newName, options) => {
    renameSnapshot(oldName, newName, options.team);
  });

program
  .command('diff')
  .description('Compare current workspace with a snapshot')
  .option('-n, --name <name>', 'Snapshot to compare against')
  .action(async (options) => {
    try {
      const { diffWorkspaces } = require('../lib/manager');
      await diffWorkspaces(options.name);
    } catch (error) {
      console.error(chalk.red('❌ Error comparing workspace:'), error.message);
      process.exit(1);
    }
  });

program
  .command('share')
  .description('Create a shareable link for a snapshot')
  .option('-n, --name <name>', 'Snapshot to share')
  .action(async (options) => {
    try {
      const { share } = require('../lib/share');
      await share(options.name);
    } catch (error) {
      console.error(chalk.red('❌ Error sharing snapshot:'), error.message);
      process.exit(1);
    }
  });

program
  .command('time-travel')
  .description('Browse snapshot history')
  .action(() => {
    const { listTimeTravel } = require('../lib/manager');
    listTimeTravel();
  });

program
  .command('sync-server')
  .description('Start the local sync server for browser extension')
  .action(() => {
    const { startServer } = require('../lib/server');
    startServer();
  });

program
  .command('extension')
  .description('Browser extension management')
  .option('--setup', 'Export extension files for browser installation')
  .action((options) => {
    if (options.setup) {
      const { setupExtension } = require('../lib/extension-manager');
      setupExtension();
    } else {
      program.help();
    }
  });

program.parse();
