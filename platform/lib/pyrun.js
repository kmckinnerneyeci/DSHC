'use strict';
// Runs one of the offline Python tools in tools/ (read-only analysis of files on this computer).
const { execFile } = require('child_process');
const path = require('path');
const { httpError } = require('./store');

const TOOLS = path.resolve(__dirname, '..', '..', 'tools');

function run(script, args, { timeout = 90000 } = {}) {
  return new Promise((ok, fail) => {
    const attempt = (cmds) => execFile(cmds[0], [path.join(TOOLS, script), ...args], { timeout, windowsHide: true, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return ok(String(stdout));
      if (err.code === 'ENOENT' && cmds.length > 1) return attempt(cmds.slice(1));
      if (err.code === 'ENOENT') return fail(httpError(500, 'Python 3 was not found on the server, so this report cannot be built.'));
      return fail(httpError(500, `The tool failed: ${String(stderr || err.message).split(/\r?\n/).filter(Boolean).pop()}`));
    });
    attempt(['python', 'py', 'python3']);
  });
}

module.exports = { run };
