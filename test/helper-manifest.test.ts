import { describe, expect, it } from 'vitest'
import {
  HELPER_ASSET_NAMES,
  HELPER_CHECKSUM_ASSET,
  HELPER_REPO,
  HELPER_SHA256,
  HELPER_VERSION,
  SHA256_PATTERN,
  detectPlatform,
  digestFor,
  helperAssetName,
  helperCacheDir,
  helperCachePath,
  helperChecksumsUrl,
  helperDataRoot,
  helperDownloadUrl,
  isDigestReady,
  normalizeDigest,
  parseSha256Sums
} from '../src/helper-manifest'

describe('helper release manifest', () => {
  it('uses the agreed version, repo and asset names', () => {
    expect(HELPER_VERSION).toBe('0.2.7')
    expect(HELPER_REPO).toBe('williamscohen/orca-agent-island')
    expect(HELPER_CHECKSUM_ASSET).toBe('SHA256SUMS.txt')
    expect(HELPER_ASSET_NAMES).toEqual({
      'win32-x64': 'orca-agent-island-helper-win32-x64.exe',
      'darwin-arm64': 'orca-agent-island-helper-darwin-arm64',
      'darwin-x64': 'orca-agent-island-helper-darwin-x64'
    })
    expect(helperAssetName('win32-x64')).toBe('orca-agent-island-helper-win32-x64.exe')
  })

  it('builds the GitHub Release download URLs', () => {
    expect(helperDownloadUrl('0.1.0', 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl('1.2.3', 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v1.2.3/orca-agent-island-helper-darwin-arm64'
    )
    expect(helperDownloadUrl('0.1.0', 'darwin-x64', 'acme/fork')).toBe(
      'https://github.com/acme/fork/releases/download/v0.1.0/orca-agent-island-helper-darwin-x64'
    )
    expect(helperChecksumsUrl('0.1.0')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/SHA256SUMS.txt'
    )
  })

  it('ships v0.1.0 digests matching the release SHA256SUMS.txt', () => {
    const sums = [
      'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019  orca-agent-island-helper-win32-x64.exe',
      'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb  orca-agent-island-helper-darwin-arm64',
      '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6  orca-agent-island-helper-darwin-x64'
    ].join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.1.0']).toEqual({
      'win32-x64': parsed['orca-agent-island-helper-win32-x64.exe'],
      'darwin-arm64': parsed['orca-agent-island-helper-darwin-arm64'],
      'darwin-x64': parsed['orca-agent-island-helper-darwin-x64']
    })
    for (const platform of ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const) {
      const expected = parsed[helperAssetName(platform)]
      expect(expected).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.1.0']?.[platform]).toBe(expected)
      expect(digestFor('0.1.0', platform)).toBe(expected)
      expect(isDigestReady('0.1.0', platform)).toBe(true)
    }
  })

  it('ships v0.1.1 digests matching the Release run 51750096278 SHA256SUMS.txt', () => {
    const sums = [
      'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0  orca-agent-island-helper-win32-x64.exe',
      'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a  orca-agent-island-helper-darwin-arm64',
      '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be  orca-agent-island-helper-darwin-x64'
    ].join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.1.1']).toEqual({
      'win32-x64': parsed['orca-agent-island-helper-win32-x64.exe'],
      'darwin-arm64': parsed['orca-agent-island-helper-darwin-arm64'],
      'darwin-x64': parsed['orca-agent-island-helper-darwin-x64']
    })
    for (const platform of ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const) {
      const expected = parsed[helperAssetName(platform)]
      expect(expected).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.1.1']?.[platform]).toBe(expected)
      expect(digestFor('0.1.1', platform)).toBe(expected)
      expect(isDigestReady('0.1.1', platform)).toBe(true)
    }
    // Historical v0.1.0 entries stay readable and ready alongside 0.1.1.
    const expectedOld = [
      'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
      'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
      '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
    ]
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    expect(HELPER_SHA256['0.1.0']).toEqual({
      'win32-x64': expectedOld[0],
      'darwin-arm64': expectedOld[1],
      'darwin-x64': expectedOld[2]
    })
    platforms.forEach((platform, index) => {
      expect(digestFor('0.1.0', platform)).toBe(expectedOld[index])
      expect(isDigestReady('0.1.0', platform)).toBe(true)
    })
    expect(helperDownloadUrl('0.1.1', 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.1/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl('0.1.1', 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.1/orca-agent-island-helper-darwin-arm64'
    )
  })

  it('ships v0.2.0 digests matching the Release run 51885953197 SHA256SUMS.txt', () => {
    const expected = {
      'win32-x64': 'e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858',
      'darwin-arm64': 'cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04',
      'darwin-x64': '8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3'
    } as const
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    const sums = platforms
      .map((platform) => `${expected[platform]}  ${helperAssetName(platform)}`)
      .join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.2.0']).toEqual(expected)
    for (const platform of platforms) {
      const digest = parsed[helperAssetName(platform)]
      expect(digest).toBe(expected[platform])
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.2.0']?.[platform]).toBe(digest)
      expect(digestFor('0.2.0', platform)).toBe(digest)
      expect(isDigestReady('0.2.0', platform)).toBe(true)
    }
    // Historical v0.1.0 / v0.1.1 digests remain readable and ready.
    const historical: Record<'0.1.0' | '0.1.1', readonly string[]> = {
      '0.1.0': [
        'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
        'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
        '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
      ],
      '0.1.1': [
        'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0',
        'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a',
        '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be'
      ]
    }
    for (const version of ['0.1.0', '0.1.1'] as const) {
      platforms.forEach((platform, index) => {
        expect(digestFor(version, platform)).toBe(historical[version][index])
        expect(isDigestReady(version, platform)).toBe(true)
      })
    }
    expect(helperDownloadUrl('0.2.0', 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.0/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl('0.2.0', 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.0/orca-agent-island-helper-darwin-arm64'
    )
  })

  it('ships v0.2.1 digests matching the Release run 51964063303 SHA256SUMS.txt', () => {
    const expected = {
      'win32-x64': '7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964',
      'darwin-arm64': '025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085',
      'darwin-x64': '486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e'
    } as const
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    const sums = platforms
      .map((platform) => `${expected[platform]}  ${helperAssetName(platform)}`)
      .join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.2.1']).toEqual(expected)
    for (const platform of platforms) {
      const digest = parsed[helperAssetName(platform)]
      expect(digest).toBe(expected[platform])
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.2.1']?.[platform]).toBe(digest)
      expect(digestFor('0.2.1', platform)).toBe(digest)
      expect(isDigestReady('0.2.1', platform)).toBe(true)
    }
    // Historical v0.1.0 / v0.1.1 / v0.2.0 digests remain readable and ready.
    const historical: Record<'0.1.0' | '0.1.1' | '0.2.0', readonly string[]> = {
      '0.1.0': [
        'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
        'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
        '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
      ],
      '0.1.1': [
        'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0',
        'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a',
        '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be'
      ],
      '0.2.0': [
        'e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858',
        'cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04',
        '8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3'
      ]
    }
    for (const version of ['0.1.0', '0.1.1', '0.2.0'] as const) {
      platforms.forEach((platform, index) => {
        expect(digestFor(version, platform)).toBe(historical[version][index])
        expect(isDigestReady(version, platform)).toBe(true)
      })
    }
    expect(helperDownloadUrl('0.2.1', 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.1/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl('0.2.1', 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.1/orca-agent-island-helper-darwin-arm64'
    )
  })

  it('ships v0.2.3 digests matching the Release run 52285177376 SHA256SUMS.txt', () => {
    const expected = {
      'win32-x64': '01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907',
      'darwin-arm64': '1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f',
      'darwin-x64': '1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b'
    } as const
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    const sums = platforms
      .map((platform) => `${expected[platform]}  ${helperAssetName(platform)}`)
      .join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.2.3']).toEqual(expected)
    for (const platform of platforms) {
      const digest = parsed[helperAssetName(platform)]
      expect(digest).toBe(expected[platform])
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.2.3']?.[platform]).toBe(digest)
      expect(digestFor('0.2.3', platform)).toBe(digest)
      expect(isDigestReady('0.2.3', platform)).toBe(true)
    }
    // Historical v0.1.0 / v0.1.1 / v0.2.0 / v0.2.1 digests remain readable and ready.
    const historical: Record<'0.1.0' | '0.1.1' | '0.2.0' | '0.2.1', readonly string[]> = {
      '0.1.0': [
        'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
        'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
        '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
      ],
      '0.1.1': [
        'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0',
        'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a',
        '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be'
      ],
      '0.2.0': [
        'e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858',
        'cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04',
        '8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3'
      ],
      '0.2.1': [
        '7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964',
        '025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085',
        '486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e'
      ]
    }
    for (const version of ['0.1.0', '0.1.1', '0.2.0', '0.2.1'] as const) {
      platforms.forEach((platform, index) => {
        expect(digestFor(version, platform)).toBe(historical[version][index])
        expect(isDigestReady(version, platform)).toBe(true)
      })
    }
    expect(helperDownloadUrl('0.2.3', 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl('0.2.3', 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/orca-agent-island-helper-darwin-arm64'
    )
    expect(helperDownloadUrl('0.2.3', 'darwin-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/orca-agent-island-helper-darwin-x64'
    )
    expect(helperCachePath('darwin-arm64', '0.2.3', { homeDir: '/Users/me', env: {}, platform: 'darwin' })).toBe(
      '/Users/me/Library/Application Support/orca-agent-island/bin/0.2.3/orca-agent-island-helper-darwin-arm64'
    )
  })

  it('ships v0.2.4 digests matching the Release run 52459497647 SHA256SUMS.txt', () => {
    const expected = {
      'win32-x64': '76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43',
      'darwin-arm64': 'd57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4',
      'darwin-x64': '143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3'
    } as const
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    const sums = platforms
      .map((platform) => `${expected[platform]}  ${helperAssetName(platform)}`)
      .join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.2.4']).toEqual(expected)
    for (const platform of platforms) {
      const digest = parsed[helperAssetName(platform)]
      expect(digest).toBe(expected[platform])
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.2.4']?.[platform]).toBe(digest)
      expect(digestFor('0.2.4', platform)).toBe(digest)
      expect(isDigestReady('0.2.4', platform)).toBe(true)
    }
    // Historical v0.1.0 / v0.1.1 / v0.2.0 / v0.2.1 / v0.2.3 digests stay ready.
    const historical: Record<'0.1.0' | '0.1.1' | '0.2.0' | '0.2.1' | '0.2.3', readonly string[]> = {
      '0.1.0': [
        'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
        'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
        '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
      ],
      '0.1.1': [
        'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0',
        'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a',
        '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be'
      ],
      '0.2.0': [
        'e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858',
        'cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04',
        '8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3'
      ],
      '0.2.1': [
        '7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964',
        '025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085',
        '486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e'
      ],
      '0.2.3': [
        '01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907',
        '1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f',
        '1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b'
      ]
    }
    for (const version of ['0.1.0', '0.1.1', '0.2.0', '0.2.1', '0.2.3'] as const) {
      platforms.forEach((platform, index) => {
        expect(digestFor(version, platform)).toBe(historical[version][index])
        expect(isDigestReady(version, platform)).toBe(true)
      })
    }
    expect(helperDownloadUrl('0.2.4', 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl('0.2.4', 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-darwin-arm64'
    )
    expect(helperDownloadUrl('0.2.4', 'darwin-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-darwin-x64'
    )
    expect(helperCachePath('darwin-arm64', '0.2.4', { homeDir: '/Users/me', env: {}, platform: 'darwin' })).toBe(
      '/Users/me/Library/Application Support/orca-agent-island/bin/0.2.4/orca-agent-island-helper-darwin-arm64'
    )
  })

  it('ships v0.2.7 digests matching the Release run 52687160913 SHA256SUMS.txt', () => {
    expect(HELPER_VERSION).toBe('0.2.7')
    const expected = {
      'win32-x64': '2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72',
      'darwin-arm64': 'e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9',
      'darwin-x64': '120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5'
    } as const
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    const sums = platforms
      .map((platform) => `${expected[platform]}  ${helperAssetName(platform)}`)
      .join('\n')
    const parsed = parseSha256Sums(sums)
    expect(HELPER_SHA256['0.2.7']).toEqual(expected)
    for (const platform of platforms) {
      const digest = parsed[helperAssetName(platform)]
      expect(digest).toBe(expected[platform])
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(HELPER_SHA256['0.2.7']?.[platform]).toBe(digest)
      expect(digestFor('0.2.7', platform)).toBe(digest)
      expect(isDigestReady('0.2.7', platform)).toBe(true)
    }
    expect(helperDownloadUrl(HELPER_VERSION, 'win32-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.7/orca-agent-island-helper-win32-x64.exe'
    )
    expect(helperDownloadUrl(HELPER_VERSION, 'darwin-arm64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.7/orca-agent-island-helper-darwin-arm64'
    )
    expect(helperDownloadUrl(HELPER_VERSION, 'darwin-x64')).toBe(
      'https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.7/orca-agent-island-helper-darwin-x64'
    )
    expect(helperCachePath('darwin-arm64', undefined, { homeDir: '/Users/me', env: {}, platform: 'darwin' })).toBe(
      '/Users/me/Library/Application Support/orca-agent-island/bin/0.2.7/orca-agent-island-helper-darwin-arm64'
    )
  })

  it('refuses empty or malformed digests (including 0.2.7) from an injected manifest', () => {
    const platforms = ['win32-x64', 'darwin-arm64', 'darwin-x64'] as const
    for (const version of ['0.1.0', '0.1.1', '0.2.0', '0.2.1', '0.2.3', '0.2.4', '0.2.7'] as const) {
      const placeholder = {
        [version]: { 'win32-x64': '', 'darwin-arm64': '', 'darwin-x64': '' }
      }
      for (const platform of platforms) {
        expect(digestFor(version, platform, placeholder)).toBeNull()
        expect(isDigestReady(version, platform, placeholder)).toBe(false)
      }
      const malformed = {
        [version]: {
          'win32-x64': `sha256:${'a'.repeat(64)}`,
          'darwin-arm64': 'a'.repeat(63),
          'darwin-x64': 'a'.repeat(65)
        }
      }
      for (const platform of platforms) {
        expect(digestFor(version, platform, malformed)).toBeNull()
        expect(isDigestReady(version, platform, malformed)).toBe(false)
      }
      const mixed = {
        [version]: { 'win32-x64': 'not-hex', 'darwin-arm64': 'z'.repeat(64), 'darwin-x64': 'a'.repeat(64) }
      }
      expect(digestFor(version, 'win32-x64', mixed)).toBeNull()
      expect(digestFor(version, 'darwin-arm64', mixed)).toBeNull()
      // A valid digest on another platform stays usable independently.
      expect(digestFor(version, 'darwin-x64', mixed)).toBe('a'.repeat(64))
      const nulled = {
        [version]: { 'win32-x64': null, 'darwin-arm64': undefined, 'darwin-x64': '  ' }
      }
      for (const platform of platforms) {
        expect(digestFor(version, platform, nulled as never)).toBeNull()
        expect(isDigestReady(version, platform, nulled as never)).toBe(false)
      }
    }
  })

  it('normalizes and validates 64-hex digests', () => {
    const good = 'a'.repeat(64)
    expect(normalizeDigest(good.toUpperCase())).toBe(good)
    expect(normalizeDigest(`  ${good}  `)).toBe(good)
    expect(normalizeDigest('')).toBeNull()
    expect(normalizeDigest('a'.repeat(63))).toBeNull()
    expect(normalizeDigest('g'.repeat(64))).toBeNull()
    expect(normalizeDigest(`sha256:${good}`)).toBeNull()
    expect(normalizeDigest(null)).toBeNull()
    expect(normalizeDigest(123)).toBeNull()
    expect(SHA256_PATTERN.test(good)).toBe(true)
  })

  it('reads digests from an injected manifest', () => {
    const digest = 'b'.repeat(64)
    const manifest = { '2.0.0': { 'win32-x64': digest, 'darwin-arm64': 'not-hex' } }
    expect(digestFor('2.0.0', 'win32-x64', manifest)).toBe(digest)
    expect(isDigestReady('2.0.0', 'win32-x64', manifest)).toBe(true)
    expect(digestFor('2.0.0', 'darwin-arm64', manifest)).toBeNull()
    expect(digestFor('2.0.0', 'darwin-x64', manifest)).toBeNull()
    expect(digestFor('9.9.9', 'win32-x64', manifest)).toBeNull()
  })

  it('detects supported platforms only', () => {
    expect(detectPlatform('win32', 'x64')).toBe('win32-x64')
    expect(detectPlatform('darwin', 'arm64')).toBe('darwin-arm64')
    expect(detectPlatform('darwin', 'x64')).toBe('darwin-x64')
    expect(detectPlatform('win32', 'arm64')).toBeNull()
    expect(detectPlatform('linux', 'x64')).toBeNull()
    expect(detectPlatform('darwin', 'ia32')).toBeNull()
  })

  it('computes the per-user cache locations', () => {
    const win = helperCachePath('win32-x64', '0.1.0', { env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, platform: 'win32' })
    expect(win?.replace(/\\/g, '/')).toBe('C:/Users/me/AppData/Local/orca-agent-island/bin/0.1.0/orca-agent-island-helper-win32-x64.exe')

    const macArm = helperCachePath('darwin-arm64', '0.1.0', { homeDir: '/Users/me', env: {}, platform: 'darwin' })
    expect(macArm).toBe('/Users/me/Library/Application Support/orca-agent-island/bin/0.1.0/orca-agent-island-helper-darwin-arm64')

    const macX64 = helperCachePath('darwin-x64', '0.2.0', { homeDir: '/Users/me', env: {}, platform: 'darwin' })
    expect(macX64).toBe('/Users/me/Library/Application Support/orca-agent-island/bin/0.2.0/orca-agent-island-helper-darwin-x64')

    expect(helperCacheDir('win32-x64', '0.1.0', { env: { LOCALAPPDATA: 'C:\\L' }, platform: 'win32' })?.replace(/\\/g, '/')).toBe('C:/L/orca-agent-island/bin/0.1.0')
    expect(helperDataRoot({ platform: 'win32', env: {} })).toBeNull()
    expect(helperDataRoot({ platform: 'darwin', env: {}, homeDir: '' })).toBeNull()
    expect(helperCachePath('win32-x64', '0.1.0', { env: {}, platform: 'win32' })).toBeNull()
    expect(helperCacheDir('darwin-arm64', '0.1.0', { env: {}, platform: 'win32' })).toBeNull()
  })

  it('parses SHA256SUMS.txt lines and skips malformed ones', () => {
    const a = '1'.repeat(64)
    const b = '2'.repeat(64)
    const c = '3'.repeat(64)
    const text = [
      '# comment',
      '',
      `${a}  orca-agent-island-helper-win32-x64.exe`,
      `${b.toUpperCase()} *orca-agent-island-helper-darwin-arm64`,
      `${c}\torca-agent-island-helper-darwin-x64`,
      'not a digest  file.bin',
      `${'z'.repeat(64)}  badhex.bin`
    ].join('\r\n')
    expect(parseSha256Sums(text)).toEqual({
      'orca-agent-island-helper-win32-x64.exe': a,
      'orca-agent-island-helper-darwin-arm64': b,
      'orca-agent-island-helper-darwin-x64': c
    })
  })
})
