import { parsePublicResultPath } from '../publicResultLink'

describe('parsePublicResultPath', () => {
  it('parses a path without a leading slash', () => {
    expect(parsePublicResultPath('r/acme/AbC_-12')).toEqual({ domain: 'acme', token: 'AbC_-12' })
  })

  it('drops the query string from the token', () => {
    expect(parsePublicResultPath('/r/acme/tok?x=1')).toEqual({ domain: 'acme', token: 'tok' })
  })

  it('does not match the logged-in exam result link', () => {
    expect(parsePublicResultPath('student/exam-results/acme')).toBeNull()
  })

  it('needs both domain and token', () => {
    expect(parsePublicResultPath('r/acme')).toBeNull()
  })

  it('decodes the domain', () => {
    expect(parsePublicResultPath('r/a%20b/t')).toEqual({ domain: 'a b', token: 't' })
  })
})
