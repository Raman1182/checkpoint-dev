const { lock } = require('../lib/snapshot');
const { restore } = require('../lib/restorer');

async function handleHook(type) {
  try {
    if (type === 'post-checkout') {
      console.log('Checkpoint: Git checkout detected. Attempting auto-restore...');
      await restore({ name: 'default' }); // Fallback to default
    } else if (type === 'pre-push' || type === 'manual-lock') {
      console.log('Checkpoint: Locking workspace before event...');
      await lock({ name: 'default' });
    }
  } catch (e) {
    // Hooks should fail silently to not block git operations
  }
}

const type = process.argv[2];
handleHook(type);
