import qs from 'qs'
import axios, { AxiosInstance } from 'axios'
import { applyVersionHeaders } from '@/services/api/versionHeaders'
import { AcademyHeaders, BASE_URL, LANGUAGE, LanguageHeaders, STUDENT_URL } from '@/utils/constants'
import { getDataStorage } from '@/utils/storage'
import type { PublicResultLink } from '@/navigators/publicResultLink'
import type { PublicResultBundleParams, PublicResultNotesQuery } from '../configs/type'

/**
 * Anonymous client: no stored access token, no refresh / 401-logout interceptors, no logging.
 * The academy comes from the link, never from the signed-in user.
 */
const publicApi: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
  paramsSerializer: { serialize: params => qs.stringify(params, { arrayFormat: 'repeat' }) },
})

publicApi.interceptors.request.use(async config => {
  const language = await getDataStorage(LANGUAGE)
  if (language) config.headers[LanguageHeaders] = `${language}`
  applyVersionHeaders(config.headers)
  return config
})

const buildConfig = (link: PublicResultLink, params?: object) => ({
  headers: { [AcademyHeaders]: link.domain },
  params,
})

const resultUrl = (link: PublicResultLink, suffix = '') =>
  `/api/public/exam-results/${encodeURIComponent(link.token)}${suffix}`

export const getPublicResultSummaryApi = (link: PublicResultLink) =>
  publicApi.get(resultUrl(link), buildConfig(link))

export const getPublicResultBundleApi = (link: PublicResultLink, params: PublicResultBundleParams) =>
  publicApi.get(resultUrl(link, '/bundle'), buildConfig(link, params))

export const getPublicResultNotesApi = (link: PublicResultLink, query: PublicResultNotesQuery) =>
  publicApi.get(resultUrl(link, '/notes'), buildConfig(link, query))

export const buildPublicResultWebUrl = (link: PublicResultLink): string =>
  `${STUDENT_URL.replace(/\/$/, '')}/r/${encodeURIComponent(link.domain)}/${link.token}`
