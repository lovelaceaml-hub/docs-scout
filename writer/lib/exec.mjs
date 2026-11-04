/**
 * Promise wrapper around child_process.execFile with one contract: it always
 * resolves to { error, stdout, stderr } and never rejects. A synchronous throw
 * from execImpl (for example invalid arguments) resolves with { error } and the
 * error message as stderr. Callers pass their own options (timeout, maxBuffer).
 */
export function execFileP(execImpl, command, args, options) {
  return new Promise((resolve) => {
    try {
      execImpl(command, args, options, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
    } catch (error) {
      resolve({ error, stdout: "", stderr: String(error?.message || error) });
    }
  });
}
