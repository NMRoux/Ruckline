import { spawn } from 'child_process';
import path from 'path';

const ALLOWED_COMMANDS = new Set([
  'catalog',
  'score_batch',
  'backtest',
  'optimize',
  'train_defaults',
  'predict',
  'fetch_feeds',
]);

const CLI_PATH = path.resolve(process.cwd(), 'python', 'cli.py');

export async function runPythonCommand<T = unknown>(
  command: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 45000
): Promise<T> {
  if (!ALLOWED_COMMANDS.has(command)) {
    throw new Error(`Unsupported Python command: ${command}`);
  }

  return new Promise<T>((resolve, reject) => {
    const child = spawn('python3', [CLI_PATH, command], {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: process.cwd(),
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`Python analytics task "${command}" timed out after ${timeoutMs}ms.`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Failed to start Python engine: ${err.message}`));
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const stdout = Buffer.concat(stdoutChunks).toString('utf-8').trim();
      const stderr = Buffer.concat(stderrChunks).toString('utf-8').trim();

      if (code !== 0) {
        reject(new Error(stderr || `Python analytics process exited with code ${code}`));
        return;
      }

      try {
        resolve(JSON.parse(stdout) as T);
      } catch (parseErr) {
        reject(
          new Error(
            `Invalid JSON from Python engine (${command}): ${
              parseErr instanceof Error ? parseErr.message : 'parse error'
            }`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}
