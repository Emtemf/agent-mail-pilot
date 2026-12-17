import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

// AgentComm 0.21.1 launches Git directly in both its SDK and CLI. Keep
// this workaround local to Pilot processes until upstream sets windowsHide.
if (process.platform === 'win32') {
  const { spawn } = childProcess;
  childProcess.spawn = function (file, args, options) {
    if (file !== 'git' || !Array.isArray(args)) return spawn(...arguments);
    return spawn(file, args, { ...options, windowsHide: true });
  };
  syncBuiltinESMExports();
}
