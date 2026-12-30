import { parseLinkQr } from '../utils/parseLinkQr'

describe('parseLinkQr', () => {
  test('a touchstudy-link QR gives its key', () => {
    expect(parseLinkQr('touchstudy-link:abc')).toEqual({ key: 'abc' })
  })

  test('the key is trimmed', () => {
    expect(parseLinkQr('  touchstudy-link: 3f2b-guid \n')).toEqual({ key: '3f2b-guid' })
  })

  test('the old email_code QR is rejected', () => {
    expect(parseLinkQr('a@b.com_ABC123')).toBeNull()
  })

  test('the prefix without a key is rejected', () => {
    expect(parseLinkQr('touchstudy-link:')).toBeNull()
    expect(parseLinkQr('touchstudy-link:   ')).toBeNull()
  })

  test('other text is rejected', () => {
    expect(parseLinkQr('')).toBeNull()
    expect(parseLinkQr('https://example.com/touchstudy-link:abc')).toBeNull()
  })
})
