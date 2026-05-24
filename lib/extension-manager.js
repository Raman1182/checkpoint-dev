const fs = require('fs');
const path = require('path');
const os = require('os');
const chalk = require('chalk');

function setupExtension() {
  const targetDir = path.join(os.homedir(), '.checkpoint', 'extension');
  const sourceDir = path.join(__dirname, '..', 'extension');

  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // Copy manifest and background.js
  const files = ['manifest.json', 'background.js'];
  
  try {
    files.forEach(file => {
      const src = path.join(sourceDir, file);
      const dest = path.join(targetDir, file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, dest);
      }
    });

    console.log(chalk.green('\n✅ Extension files exported to: ') + chalk.bold(targetDir));
    console.log(chalk.cyan('\nTo install in your browser:'));
    console.log(chalk.white('1. Open Chrome/Edge and go to ') + chalk.bold('chrome://extensions/'));
    console.log(chalk.white('2. Enable "Developer mode" (top right)'));
    console.log(chalk.white('3. Click "Load unpacked" and select the folder: ') + chalk.bold(targetDir));
    console.log(chalk.gray('\nNote: You only need to do this once.'));
  } catch (err) {
    console.error(chalk.red('❌ Failed to export extension:'), err.message);
  }
}

module.exports = { setupExtension };
