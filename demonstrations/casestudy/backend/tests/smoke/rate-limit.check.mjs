// Proves the window ROLLS rather than resetting on a fixed boundary.
// A fixed one-minute bucket would allow 100 requests at 11:00:59 and another
// 100 at 11:01:00. This asserts that cannot happen.
import { SlidingWindowCounter } from '../../src/platform/rate-limit.js';

let clock = 1_000_000_000_000;
const counter = new SlidingWindowCounter({
  max: 100, windowMs: 60_000, bucketMs: 30_000, now: () => clock,
});

const burst = (n) => { let ok = 0; for (let i = 0; i < n; i++) if (counter.hit('1.2.3.4').allowed) ok++; return ok; };

const results = [];

// t=0s: spend the whole budget inside one bucket.
results.push(['100 requests at t=0s', burst(100), 100]);
results.push(['1 more immediately',   burst(1),   0]);

// t=31s: a fixed-window limiter would have reset here. A rolling one must not.
clock += 31_000;
results.push(['1 request at t=31s (fixed window would allow)', burst(1), 0]);

// t=61s: the t=0 bucket has now aged out of the 60s window.
clock += 30_000;
results.push(['100 requests at t=61s', burst(100), 100]);

// Eviction of idle clients.
clock += 200_000;
const evicted = counter.sweep();
results.push(['idle client evicted', evicted, 1]);

let pass = true;
for (const [label, actual, expected] of results) {
  const ok = actual === expected;
  if (!ok) pass = false;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(46)} allowed=${actual} expected=${expected}`);
}
console.log(`\noverall: ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
