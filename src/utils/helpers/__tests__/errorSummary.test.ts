import { errorSummary } from '../errorSummary'

describe('errorSummary', () => {
  test('an axios error logs its status only, never its config or headers', () => {
    const error = { message: 'Request failed', response: { status: 403 }, config: { headers: { Authorization: 'Bearer x' } } }
    expect(errorSummary(error)).toBe(403)
  })

  test('an error without a response logs its message', () => {
    expect(errorSummary(new Error('Network Error'))).toBe('Network Error')
  })

  test('nothing usable logs nothing', () => {
    expect(errorSummary(undefined)).toBeUndefined()
    expect(errorSummary(null)).toBeUndefined()
  })
})
