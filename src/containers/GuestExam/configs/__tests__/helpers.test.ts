import { classifyGuestWaitError, formatGuestElapsed, getGuestErrorMessage, isTeacherNotJoinedError, isValidGuestPhone, normalizeGuestName, parseAcademyId, sanitizeGuestCode, withStudySpaceFirst, writeCodeAt } from '../helpers'

jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'generic' }))

const t = ((key: string, options?: Record<string, string>) =>
  options ? `${key}:${JSON.stringify(options)}` : key) as unknown as Parameters<typeof getGuestErrorMessage>[0]

describe('sanitizeGuestCode', () => {
  it('keeps the case and drops anything that cannot be in a code', () => {
    expect(sanitizeGuestCode(' aB-3 kZ9 ')).toBe('aB3kZ')
  })
})

describe('writeCodeAt', () => {
  it('replaces one box in place and keeps the boxes after it', () => {
    expect(writeCodeAt('aB3kZ', 1, 'x')).toEqual({ code: 'ax3kZ', focusIndex: 2 })
  })

  it('fills forward from the box on paste and keeps the case', () => {
    expect(writeCodeAt('a', 1, 'Bc')).toEqual({ code: 'aBc', focusIndex: 3 })
    expect(writeCodeAt('', 0, 'aB3kZ9')).toEqual({ code: 'aB3kZ', focusIndex: 4 })
  })

  it('never leaves a gap when a later box is used on a short code', () => {
    expect(writeCodeAt('ab', 4, 'c')).toEqual({ code: 'abc', focusIndex: 3 })
  })
})

describe('isValidGuestPhone', () => {
  it('accepts 10 or 11 digits with single -, . or space separators', () => {
    expect(isValidGuestPhone('010-1234-5678')).toBe(true)
    expect(isValidGuestPhone('010 1234 5678')).toBe(true)
    expect(isValidGuestPhone('010.123.4567')).toBe(true)
    expect(isValidGuestPhone('01012345678')).toBe(true)
  })

  it('rejects blanks, wrong lengths and other characters', () => {
    expect(isValidGuestPhone('')).toBe(false)
    expect(isValidGuestPhone('010-1234')).toBe(false)
    expect(isValidGuestPhone('010--1234-5678')).toBe(false)
    expect(isValidGuestPhone('+82 10 1234 5678')).toBe(false)
    expect(isValidGuestPhone('010123456789')).toBe(false)
  })
})

describe('getGuestErrorMessage', () => {
  it('maps 429 to the friendly wait message and BE codes to copy', () => {
    expect(getGuestErrorMessage(t, { response: { status: 429, data: 'Too many requests.' } })).toBe('guest_too_many_requests')
    expect(getGuestErrorMessage(t, { response: { status: 404, data: { message: 'InvalidExamCode' } } })).toBe('guest_code_invalid')
    expect(getGuestErrorMessage(t, { response: { status: 400, data: { message: 'ConsentRequired' } } })).toBe('guest_consent_required')
    expect(getGuestErrorMessage(t, { response: { status: 401 } })).toBe('guest_session_ended')
    expect(getGuestErrorMessage(t, { response: { status: 500 } })).toBe('generic')
  })
})

describe('formatGuestElapsed', () => {
  it('shows minutes and zero-padded seconds', () => {
    expect(formatGuestElapsed(t, 2172)).toBe('mins_mins_seconds_seconds:{"mins":"36","seconds":"12"}')
    expect(formatGuestElapsed(t, 65)).toBe('mins_mins_seconds_seconds:{"mins":"1","seconds":"05"}')
  })
})

describe('isTeacherNotJoinedError', () => {
  it('matches the server message in the response body', () => {
    expect(isTeacherNotJoinedError({ response: { status: 500, data: { message: 'Teacher has not joined' } } })).toBe(true)
    expect(isTeacherNotJoinedError({ response: { status: 500, data: 'Teacher has not joined' } })).toBe(true)
  })

  it('matches the TeacherNotJoined errorKey', () => {
    expect(isTeacherNotJoinedError({ response: { status: 420, data: { errorKey: 'TeacherNotJoined', title: 'x' } } })).toBe(true)
  })

  it('ignores other errors', () => {
    expect(isTeacherNotJoinedError({ response: { status: 500, data: { message: 'Exam not found' } } })).toBe(false)
    expect(isTeacherNotJoinedError(new Error('network'))).toBe(false)
    expect(isTeacherNotJoinedError(undefined)).toBe(false)
  })
})

describe('withStudySpaceFirst', () => {
  const studySpace = { name: 'My study space', domain: '', isLearningSpace: true }
  const a = { name: 'A', domain: 'a', isLearningSpace: false }
  const b = { name: 'B', domain: 'b', isLearningSpace: false }

  it('returns only the study space for an empty list', () => {
    expect(withStudySpaceFirst([], studySpace)).toEqual([studySpace])
  })

  it('drops a server learning-space row and puts the study space first', () => {
    const server = { name: 'Study Space', domain: '', isLearningSpace: true }
    expect(withStudySpaceFirst([a, server, b], studySpace)).toEqual([studySpace, a, b])
  })

  it('keeps the academies in their order', () => {
    expect(withStudySpaceFirst([b, a], studySpace)).toEqual([studySpace, b, a])
  })
})

describe('parseAcademyId', () => {
  it('reads a positive integer id, trimmed', () => {
    expect(parseAcademyId('12')).toBe(12)
    expect(parseAcademyId(' 7 ')).toBe(7)
    expect(parseAcademyId('2147483647')).toBe(2147483647)
  })

  it('returns undefined for anything else', () => {
    ;[undefined, null, '', '0', '-3', 'abc', '1.5', '012', '2147483648'].forEach(value =>
      expect(parseAcademyId(value)).toBeUndefined()
    )
  })
})

describe('normalizeGuestName', () => {
  it('trims and collapses whitespace runs', () => {
    expect(normalizeGuestName('Jisoo  Kim ')).toBe('Jisoo Kim')
    expect(normalizeGuestName(' Jisoo\t\n Kim')).toBe('Jisoo Kim')
  })

  it('leaves a name without whitespace untouched (no letter s eaten)', () => {
    expect(normalizeGuestName('Kris')).toBe('Kris')
    expect(normalizeGuestName('Jisoo')).toBe('Jisoo')
  })
})

describe('classifyGuestWaitError', () => {
  const httpError = (status: number, data?: unknown) => ({ response: { status, data } })

  it('teacher has not joined -> keepWaiting', () => {
    expect(classifyGuestWaitError({ response: { data: { message: 'Teacher has not joined' } } })).toBe('keepWaiting')
    expect(classifyGuestWaitError(httpError(400, { message: 'Teacher has not joined' }))).toBe('keepWaiting')
  })

  it('401 -> sessionEnded', () => {
    expect(classifyGuestWaitError(httpError(401))).toBe('sessionEnded')
  })

  it.each([403, 404, 420])('%i -> fatal', status => {
    expect(classifyGuestWaitError(httpError(status))).toBe('fatal')
  })

  it('network error (no response) -> transient', () => {
    expect(classifyGuestWaitError(new Error('Network Error'))).toBe('transient')
    expect(classifyGuestWaitError(undefined)).toBe('transient')
  })

  it('429 -> keepWaiting (rate limited, not a failure)', () => {
    expect(classifyGuestWaitError(httpError(429))).toBe('keepWaiting')
  })

  it('500 -> transient', () => {
    expect(classifyGuestWaitError(httpError(500))).toBe('transient')
  })
})
