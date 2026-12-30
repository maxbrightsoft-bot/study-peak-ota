import { joinExamAfterSwitch } from '../joinExamAfterSwitch'

const academy = { id: 3, name: 'Sample', image: '', domain: 'sample', roles: ['Student'] }

const setup = (switchResult: boolean) => {
  const switchAcademy = jest.fn(() => Promise.resolve(switchResult))
  const joinExam = jest.fn(() => Promise.resolve())
  return { switchAcademy, joinExam }
}

describe('joinExamAfterSwitch', () => {
  test('pusherSwitchFailed: a failed switch joins nothing in the current academy', async () => {
    const deps = setup(false)

    const joined = await joinExamAfterSwitch('EX1', academy, { currentDomain: 'other', ...deps })

    expect(joined).toBe(false)
    expect(deps.switchAcademy).toHaveBeenCalledWith(academy)
    expect(deps.joinExam).not.toHaveBeenCalled()
  })

  test('a successful switch joins the exam in the new academy', async () => {
    const deps = setup(true)

    const joined = await joinExamAfterSwitch('EX1', academy, { currentDomain: 'other', ...deps })

    expect(joined).toBe(true)
    expect(deps.joinExam).toHaveBeenCalledWith('EX1')
  })

  test('already in the academy: joins without switching', async () => {
    const deps = setup(false)

    const joined = await joinExamAfterSwitch('EX1', academy, { currentDomain: 'sample', ...deps })

    expect(joined).toBe(true)
    expect(deps.switchAcademy).not.toHaveBeenCalled()
    expect(deps.joinExam).toHaveBeenCalledWith('EX1')
  })
})
