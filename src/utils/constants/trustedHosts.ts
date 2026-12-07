import { STUDENT_URL } from './index'

const HTTPS_HOST = /^https:\/\/([^/?#@\s]+)(?=[/?#]|$)/i

/** Lower-cased host of an https URL, or null. No userinfo, no whitespace. */
export const getHttpsHost = (url: string): string | null => {
  const match = HTTPS_HOST.exec((url || '').trim())
  return match ? match[1].toLowerCase() : null
}

const buildTrustedHosts = (): string[] => {
  const hosts = ['student.studypeak.io', 'student-studypeak.brightsoftsolution.com']
  const configuredHost = getHttpsHost(STUDENT_URL)
  if (configuredHost) hosts.push(configuredHost)
  if (__DEV__) hosts.push('rsglhbbr-8080.asse.devtunnels.ms')
  return Array.from(new Set(hosts))
}

export const TRUSTED_WEB_HOSTS: string[] = buildTrustedHosts()

export const isTrustedWebUrl = (url: string): boolean => {
  const host = getHttpsHost(url)
  return !!host && TRUSTED_WEB_HOSTS.includes(host)
}
