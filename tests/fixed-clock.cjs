// Test child processes may pin the clock without exposing a production clock override.
const instant = Date.parse(process.env.AP_TEST_NOW || '');
if (Number.isFinite(instant)) {
  const NativeDate = Date;
  global.Date = class FixedDate extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  };
}
