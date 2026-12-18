/** Wrap an async route so rejected promises reach the error handler (Express 4). */
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Parse a positive integer parameter or throw a 400. */
function intParam(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    const err = new Error(`${name} must be a positive integer`);
    err.status = 400;
    throw err;
  }
  return n;
}

module.exports = { h, intParam };
