// One time zone on every machine: tests of "the same day" prove nothing when the machine is set to UTC.
module.exports = async () => {
  process.env.TZ = 'Asia/Seoul'
}
