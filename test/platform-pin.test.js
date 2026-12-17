import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';

const root = fileURLToPath(new URL('../', import.meta.url));
test('uses the recorded immutable Platform commit and package versions', () => {
  assertConsumerPin({ root,
  "expectedCommit": "1052735303650a97137dfba6f9d95376f1a56f27",
  "packages": {
    "worker-core": "0.23.0",
    "test-core": "0.9.0"
  },
  "lockfiles": [
    {
      "path": "package-lock.json",
      "packages": {
        "shared/dust-wave-platform/packages/worker-core": "0.23.0",
        "shared/dust-wave-platform/packages/test-core": "0.9.0"
      }
    }
  ]

  });
});
