import { parseExamQr } from '../qr'

describe('parseExamQr', () => {
  it('reads the academy and the code from a take-exam link', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=EUM&code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('reads the academy and the code from the new student path', () => {
    expect(parseExamQr('https://student.studypeak.io/student/take/exam?academy=EUM&code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('reads academy and code from /student/take-exam', () => {
    expect(parseExamQr('https://student.studypeak.io/student/take-exam?academy=EUM&code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('reads the domain from the path', () => {
    expect(parseExamQr('https://student.studypeak.io/student/take-exam/EUM?code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('decodes the path domain and accepts a trailing slash after it', () => {
    expect(parseExamQr('https://student.studypeak.io/student/take-exam/sky%2Dkorean/?code=aB3kZ')).toEqual({ domain: 'sky-korean', code: 'aB3kZ' })
  })

  it('query academy wins over the path domain', () => {
    expect(parseExamQr('https://student.studypeak.io/student/take-exam/OTHER?academy=EUM&code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('rejects deeper /student/take-exam paths', () => {
    expect(parseExamQr('https://student.studypeak.io/student/take-exam/aB3kZ/info?code=aB3kZ')).toBeNull()
  })

  it('keeps the case of the code', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=eum&code=AbCdE')?.code).toBe('AbCdE')
  })

  it('accepts the parameters in any order and URL-escaped values', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?code=Xy9Kp&academy=seoul%2Dmath')).toEqual({ domain: 'seoul-math', code: 'Xy9Kp' })
  })

  it('treats a link without an academy as Study Space', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?code=aB3kZ')).toEqual({ domain: '', code: 'aB3kZ' })
  })

  it('accepts a trailing slash on the path', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam/?academy=EUM&code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('returns null for anything that is not a take-exam link with a 5-character code', () => {
    expect(parseExamQr('hello')).toBeNull()
    expect(parseExamQr('')).toBeNull()
    expect(parseExamQr('https://student.studypeak.io/login?academy=EUM&code=aB3kZ')).toBeNull()
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=EUM')).toBeNull()
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=EUM&code=aB3')).toBeNull()
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=EUM&code=aB3k!')).toBeNull()
  })

  it.each([
    'https://evil.example/student/take-exam?academy=abc&code=AB12C',
    'http://student.studypeak.io/student/take-exam?academy=abc&code=AB12C',
    'javascript:alert(1)//student/take-exam?code=AB12C',
    'https://student.studypeak.io.evil.example/take-exam?code=AB12C',
    'https://student.studypeak.io@evil.example/take-exam?code=AB12C',
    'https://student.studypeak.io/student/take-exam?academy=a%2Fb&code=AB12C',
  ])('rejects untrusted or malformed link %s', url => {
    expect(parseExamQr(url)).toBeNull()
  })

  it('accepts a trusted host regardless of case', () => {
    expect(parseExamQr('https://Student.StudyPeak.IO/take-exam?academy=EUM&code=aB3kZ')).toEqual({ domain: 'EUM', code: 'aB3kZ' })
  })

  it('accepts the second trusted host', () => {
    expect(parseExamQr('https://student-studypeak.brightsoftsolution.com/take-exam?code=aB3kZ')).toEqual({ domain: '', code: 'aB3kZ' })
  })

  it('accepts a non-ASCII academy domain', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=%ED%95%9C%EA%B8%80&code=aB3kZ')).toEqual({ domain: '한글', code: 'aB3kZ' })
  })

  it('rejects an academy domain containing a space', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=seoul%20math&code=aB3kZ')).toBeNull()
  })

  it('accepts a 200-character academy domain', () => {
    expect(parseExamQr(`https://student.studypeak.io/take-exam?academy=${'a'.repeat(200)}&code=aB3kZ`)?.domain).toHaveLength(200)
  })

  it('rejects an academy domain with dangerous characters or over 200 characters', () => {
    expect(parseExamQr('https://student.studypeak.io/take-exam?academy=a%20b%22&code=aB3kZ')).toBeNull()
    expect(parseExamQr(`https://student.studypeak.io/take-exam?academy=${'a'.repeat(201)}&code=aB3kZ`)).toBeNull()
    expect(parseExamQr('https://student.studypeak.io/student/take-exam/a%2Fb?code=aB3kZ')).toBeNull()
  })
})
