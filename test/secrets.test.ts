import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasSecret } from '../src/secrets.ts'

const x = (n: number) => 'aB3'.repeat(n)

test('keys and passwords are recognised', () => {
  for (const s of [
    `sk-${x(8)}`, 'AKIA' + 'ABCDEFGH12345678', '-----BEGIN RSA PRIVATE KEY-----', '-----BEGIN PGP PRIVATE KEY BLOCK-----', `ghp_${x(10)}`, `github_pat_${x(10)}`,
    `xoxb-${x(5)}`, `AIza${x(11)}`, `npm_${x(12)}`, `eyJ${x(5)}.eyJ${x(5)}.${x(8)}`,
    `password = ${x(6)}`, 'postgres://app:hunter22@db.test/shop',
    `sk_live_${x(8)}`, `glpat-${x(7)}`, `hf_${x(10)}`, `Authorization: Bearer ${x(8)}`, `aws_secret_access_key = ${x(4)}/K7${x(4)}`,
    'DB_PASSWORD=Sup3rS3cr3t!', 'password: hunter22',
  ]) assert.equal(hasSecret(`The value is ${s} for now`), true, s)
})

test('ordinary notes pass', () => {
  for (const s of [
    'Tokens expire after 30 days, password reset by mail.', 'Set token: process.env.API_TOKEN in the config',
    'See https://example.test:8080/a@b', 'risk-assessment-for-the-landing-page', 'secret=read from the keychain',
  ]) assert.equal(hasSecret(s), false, s)
})
