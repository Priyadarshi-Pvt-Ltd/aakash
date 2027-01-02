// Use only for isolated tests of calendar cutoffs. Timers that depend on elapsed wall time need the real clock.
const instant = Date.parse(process.env.AP_TEST_NOW || '');
if (Number.isFinite(instant)) {
  const NativeDate = Date;
  global.Date = class FixedDate extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  };
}
