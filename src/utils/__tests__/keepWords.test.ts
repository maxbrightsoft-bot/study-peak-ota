import { keepWords } from '../keepWords'

const J = '\u2060'

describe('keepWords', () => {
  it('joins the characters of a Korean word and leaves the spaces', () => {
    expect(keepWords('다시 응시')).toBe(`다${J}시 응${J}시`)
  })

  it('keeps a number, a Latin letter and a mark with their word', () => {
    expect(keepWords('2번 A반을 해요.')).toBe(`2${J}번 A${J}반${J}을 해${J}요${J}.`)
  })

  it('keeps paragraphs and other languages as they are', () => {
    expect(keepWords('Làm lại?\n\nTake it again')).toBe('Làm lại?\n\nTake it again')
    expect(keepWords('가\n\n나')).toBe('가\n\n나')
  })
})
