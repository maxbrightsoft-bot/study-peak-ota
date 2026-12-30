import { rejectLinkAccountApi } from '../apiClients'

jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn(() => Promise.resolve({ data: {} })) } }))
jest.mock('@/utils/constants', () => ({ BASE_URL: 'https://api.test' }))
const { api: mockApi } = jest.requireMock('@/services/api/apiClient')

const URL = 'https://api.test/api/accountlinks/reject/5'

beforeEach(() => jest.clearAllMocks())

test('an automatic cancel sends onlyPending=true', async () => {
  await rejectLinkAccountApi(5, { onlyPending: true })
  expect(mockApi.post).toHaveBeenCalledWith(URL, {}, { params: { onlyPending: true } })
})

test('a manual cancel does not send onlyPending', async () => {
  await rejectLinkAccountApi(5)
  expect(mockApi.post).toHaveBeenCalledWith(URL, {}, undefined)
})
