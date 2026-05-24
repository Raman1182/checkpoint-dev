const fs = require('fs');
const path = require('path');

const CONFIG_FILE_NAME = '.checkpointrc';

function loadConfig(projectRoot) {
  const configPath = path.join(projectRoot, CONFIG_FILE_NAME);
  let config = {
    ignorePatterns: [],
    tierOverrides: {},
    plugins: {
      detectors: [],
      restorers: []
    }
  };

  if (fs.existsSync(configPath)) {
    try {
      const userConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      config = { ...config, ...userConfig };
      
      // Resolve plugin paths
      if (config.plugins) {
        if (config.plugins.detectors) {
          config.plugins.detectors = config.plugins.detectors.map(p => path.resolve(projectRoot, p));
        }
        if (config.plugins.restorers) {
          config.plugins.restorers = config.plugins.restorers.map(p => path.resolve(projectRoot, p));
        }
      }
    } catch (e) {
      console.warn('Failed to parse .checkpointrc, using defaults.');
    }
  }

  return config;
}

module.exports = { loadConfig };
