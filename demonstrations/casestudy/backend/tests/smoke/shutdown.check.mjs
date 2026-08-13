// Verification harness for the graceful-shutdown sequence.
// Windows cannot deliver a real SIGINT to a child process, so this drives the
// same code path the signal handler drives and asserts the observable effects:
// hooks run in reverse order, a failing hook does not abort the rest, and the
// process exits with the code the caller asked for.
import { onShutdown, shutdown, resetShutdownHooks } from '../../src/bootstrap/shutdown.js';

const order = [];
resetShutdownHooks();

onShutdown('first-registered', () => { order.push('first-registered'); });
onShutdown('throws', () => { order.push('throws'); throw new Error('deliberate hook failure'); });
onShutdown('last-registered', async () => { order.push('last-registered'); });

process.on('exit', (code) => {
  const expected = ['last-registered', 'throws', 'first-registered'];
  const ok = JSON.stringify(order) === JSON.stringify(expected);
  process.stdout.write(`\nhook order   : ${order.join(' -> ')}\n`);
  process.stdout.write(`reverse order: ${ok ? 'PASS' : 'FAIL'}\n`);
  process.stdout.write(`exit code    : ${code} (expected 1 — one hook failed)\n`);
  process.stdout.write(`overall      : ${ok && code === 1 ? 'PASS' : 'FAIL'}\n`);
});

await shutdown('verification-harness', 0);
