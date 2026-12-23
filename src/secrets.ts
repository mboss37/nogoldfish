const PATTERNS: readonly RegExp[] = [
  /\bsk-(?=[\w-]*\d)[\w-]{16,}/,
  /\b(?:sk|rk)_(?:live|test)_\w{16,}|\bglpat-[\w-]{16,}|\bhf_[A-Za-z0-9]{20,}/,
  /\bBearer\s+(?=\S*\d)[\w.~+/=-]{16,}/i,
  /\bAKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[\w-]{30,}/,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:[^\s/@]+@/i,
  /(?:password|passwd|passwort)["']?\s*[=:]\s*["']?(?=[^\s'"]*[A-Za-z])(?=[^\s'"]*\d)[^\s'"]{8,}/i,
  /(?:secret|token|api[_-]?key)\w*["']?\s*[=:]\s*["']?(?=[^\s'"]*[A-Za-z])(?=[^\s'"]*\d)[^\s'"]{16,}/i,
]

export const hasSecret = (text: string): boolean => PATTERNS.some(p => p.test(text))
