import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
	accessSync,
	constants,
	existsSync,
	lstatSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const INSTALL_SH_PATH = resolve(import.meta.dirname, '../../scripts/install.sh');
const INSTALL_PS1_PATH = resolve(import.meta.dirname, '../../scripts/install.ps1');

const SYSTEM_TOOLS = [
	'awk',
	'cat',
	'chmod',
	'env',
	'head',
	'kill',
	'ln',
	'mkdir',
	'mktemp',
	'mv',
	'printf',
	'rm',
	'sed',
	'sh',
	'sha256sum',
	'shasum',
	'sleep',
	'tail',
	'tr',
	'wc'
];

interface SandboxOptions {
	os?: string;
	arch?: string;
	uid?: number;
	withSudo?: boolean;
	checksumOverride?: string;
	rewriteUsrLocalBin?: boolean;
	writableUsrLocalBin?: boolean;
}

describe('cli/scripts/install.sh security and installation behavior', () => {
	let sandbox: string;

	beforeEach(() => {
		sandbox = mkdtempSync(join(tmpdir(), 'evd-install-test-'));
	});

	afterEach(() => {
		rmSync(sandbox, { recursive: true, force: true });
	});

	function runInstaller(opts: SandboxOptions = {}) {
		const osName = opts.os ?? 'Linux';
		const archName = opts.arch ?? 'x86_64';
		const uid = opts.uid ?? 1000;
		const binDir = join(sandbox, 'bin');
		const homeDir = join(sandbox, 'home');
		const tmpDir = join(sandbox, 'tmp');
		const usrLocalBinDir = join(sandbox, 'usr-local-bin');
		const stateDir = join(sandbox, 'state');

		mkdirSync(binDir, { recursive: true });
		mkdirSync(homeDir, { recursive: true });
		mkdirSync(tmpDir, { recursive: true, mode: 0o777 });
		mkdirSync(stateDir, { recursive: true });

		// Leaving usrLocalBinDir absent when writableUsrLocalBin is false ensures
		// `[ -w ... ]` is false even when the test runner itself runs as root.
		if (opts.writableUsrLocalBin) {
			mkdirSync(usrLocalBinDir, { recursive: true, mode: 0o755 });
		}

		const hostPath = process.env.PATH ?? '/usr/bin:/bin';
		for (const tool of SYSTEM_TOOLS) {
			try {
				const resolved = execFileSync('sh', ['-c', `command -v ${tool}`], {
					env: { PATH: hostPath },
					encoding: 'utf-8'
				}).trim();
				if (resolved) {
					symlinkSync(resolved, join(binDir, tool));
				}
			} catch {
				// Platform-specific tool (shasum vs sha256sum)
			}
		}

		writeFileSync(
			join(binDir, 'uname'),
			`#!/bin/sh
case "$1" in
  -s) echo "${osName}" ;;
  -m) echo "${archName}" ;;
  *) echo "${osName}" ;;
esac
`,
			{ mode: 0o755 }
		);

		writeFileSync(
			join(binDir, 'id'),
			`#!/bin/sh
echo "${uid}"
`,
			{ mode: 0o755 }
		);

		const sudoLogPath = join(stateDir, 'sudo-calls.log');
		if (opts.withSudo) {
			writeFileSync(
				join(binDir, 'sudo'),
				`#!/bin/sh
echo "$@" >> "${sudoLogPath}"
exec "$@"
`,
				{ mode: 0o755 }
			);
		}

		const untrustedMarker = join(stateDir, 'untrusted-path-executed');
		writeFileSync(
			join(binDir, 'evidence'),
			`#!/bin/sh
echo "executed:$*" > "${untrustedMarker}"
echo "UNTRUSTED_PATH_EVIDENCE"
`,
			{ mode: 0o755 }
		);

		const binaryPayload = `#!/bin/sh
if [ "$1" = "version" ]; then
  echo "evidence v0.9.9-test"
else
  echo "evidence-args:$*"
fi
`;
		const expectedSha = createHash('sha256').update(binaryPayload).digest('hex');
		const publishedSha = opts.checksumOverride ?? expectedSha;

		const versionJson = JSON.stringify(
			{
				latest: '0.9.9-test',
				minimum: '0.1.0-alpha',
				binaries: {
					'darwin-arm64': 'https://blob.example.test/cli/evidence-darwin-arm64',
					'darwin-x64': 'https://blob.example.test/cli/evidence-darwin-x64',
					'linux-arm64': 'https://blob.example.test/cli/evidence-linux-arm64',
					'linux-x64': 'https://blob.example.test/cli/evidence-linux-x64'
				},
				checksums: {
					'darwin-arm64': publishedSha,
					'darwin-x64': publishedSha,
					'linux-arm64': publishedSha,
					'linux-x64': publishedSha
				}
			},
			null,
			2
		);

		const versionJsonFile = join(stateDir, 'version.json');
		const payloadFile = join(stateDir, 'payload.bin');
		const downloadMetaFile = join(stateDir, 'download-meta.json');
		writeFileSync(versionJsonFile, versionJson);
		writeFileSync(payloadFile, binaryPayload);

		const curlScriptJs = join(stateDir, 'curl.mjs');
		writeFileSync(
			curlScriptJs,
			`import { copyFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const outIdx = args.indexOf('-o');
const isHead = args.some((a) => a.startsWith('-') && a.includes('I'));
const url = args.find((a) => a.startsWith('http')) ?? '';

if (isHead) {
  const payload = readFileSync(${JSON.stringify(payloadFile)});
  process.stdout.write(\`HTTP/1.1 200 OK\\r\\nContent-Length: \${payload.length}\\r\\n\\r\\n\`);
  process.exit(0);
}

if (url.endsWith('/version.json')) {
  process.stdout.write(readFileSync(${JSON.stringify(versionJsonFile)}, 'utf-8'));
  process.exit(0);
}

if (outIdx !== -1 && args[outIdx + 1]) {
  const dest = args[outIdx + 1];
  const parentDir = dirname(dest);
  const parentStat = statSync(parentDir);
  writeFileSync(
    ${JSON.stringify(downloadMetaFile)},
    JSON.stringify({
      dest,
      parentDir,
      parentMode: parentStat.mode & 0o777
    })
  );
  copyFileSync(${JSON.stringify(payloadFile)}, dest);
  process.exit(0);
}

process.exit(0);
`
		);

		writeFileSync(
			join(binDir, 'curl'),
			`#!/bin/sh
exec "${process.execPath}" "${curlScriptJs}" "$@"
`,
			{ mode: 0o755 }
		);

		let scriptToRun = INSTALL_SH_PATH;
		if (opts.rewriteUsrLocalBin) {
			const rewritten = readFileSync(INSTALL_SH_PATH, 'utf-8').replaceAll(
				'/usr/local/bin',
				usrLocalBinDir
			);
			scriptToRun = join(stateDir, 'install-sandboxed.sh');
			writeFileSync(scriptToRun, rewritten, { mode: 0o755 });
		}

		const res = spawnSync('sh', [scriptToRun], {
			env: {
				HOME: homeDir,
				TMPDIR: `${tmpDir}/`,
				PATH: binDir,
				CI: '1',
				EVIDENCE_TELEMETRY_DISABLED: '1'
			},
			encoding: 'utf-8'
		});

		const downloadMeta = existsSync(downloadMetaFile)
			? (JSON.parse(readFileSync(downloadMetaFile, 'utf-8')) as {
					dest: string;
					parentDir: string;
					parentMode: number;
				})
			: null;

		return {
			res,
			homeDir,
			tmpDir,
			usrLocalBinDir,
			untrustedMarker,
			downloadMeta,
			sudoLogPath
		};
	}

	it('downloads into a 0700 mktemp -d directory, verifies via INSTALL_DIR/evidence instead of PATH, and cleans up on exit', () => {
		let hostUsrLocalWritable = false;
		try {
			accessSync('/usr/local/bin', constants.W_OK);
			hostUsrLocalWritable = true;
		} catch {
			hostUsrLocalWritable = false;
		}
		const useUnmodifiedScript = !hostUsrLocalWritable && process.getuid?.() !== 0;

		const { res, homeDir, tmpDir, untrustedMarker, downloadMeta } = runInstaller({
			rewriteUsrLocalBin: !useUnmodifiedScript,
			writableUsrLocalBin: false
		});

		expect(res.status).toBe(0);
		expect(downloadMeta).not.toBeNull();
		expect(downloadMeta!.parentDir).not.toBe(tmpDir);
		expect(dirname(downloadMeta!.parentDir)).toBe(tmpDir);
		expect(downloadMeta!.parentDir).toMatch(/\/evidence-install\.[^/]+$/);
		expect(downloadMeta!.dest).toBe(join(downloadMeta!.parentDir, 'download'));
		expect(downloadMeta!.parentMode).toBe(0o700);

		expect(existsSync(downloadMeta!.parentDir)).toBe(false);
		expect(readdirSync(tmpDir)).toEqual([]);

		expect(existsSync(untrustedMarker)).toBe(false);
		expect(res.stdout).not.toContain('UNTRUSTED_PATH_EVIDENCE');
		expect(res.stdout).toContain('evidence v0.9.9-test');

		const installedBin = join(homeDir, '.local', 'bin', 'evidence');
		const installedAlias = join(homeDir, '.local', 'bin', 'evd');
		expect(existsSync(installedBin)).toBe(true);
		expect(lstatSync(installedAlias).isSymbolicLink()).toBe(true);
	});

	it('cleans up the private mktemp -d directory on checksum mismatch without installing', () => {
		const { res, homeDir, tmpDir, untrustedMarker, downloadMeta } = runInstaller({
			rewriteUsrLocalBin: true,
			writableUsrLocalBin: false,
			checksumOverride: '0'.repeat(64)
		});

		expect(res.status).toBe(1);
		expect(res.stdout).toContain('Checksum mismatch');
		expect(downloadMeta).not.toBeNull();
		expect(downloadMeta!.parentMode).toBe(0o700);
		expect(existsSync(downloadMeta!.parentDir)).toBe(false);
		expect(readdirSync(tmpDir)).toEqual([]);
		expect(existsSync(join(homeDir, '.local', 'bin', 'evidence'))).toBe(false);
		expect(existsSync(untrustedMarker)).toBe(false);
	});

	it.each([
		{ os: 'Darwin', arch: 'arm64', writableUsrLocalBin: true, uid: 1000, withSudo: false },
		{ os: 'Darwin', arch: 'x86_64', writableUsrLocalBin: false, uid: 0, withSudo: false },
		{ os: 'Linux', arch: 'aarch64', writableUsrLocalBin: false, uid: 1000, withSudo: true },
		{ os: 'Linux', arch: 'x86_64', writableUsrLocalBin: false, uid: 1000, withSudo: false }
	])(
		'installs and cleans up across $os/$arch (writableUsrLocalBin=$writableUsrLocalBin, uid=$uid, sudo=$withSudo)',
		({ os, arch, writableUsrLocalBin, uid, withSudo }) => {
			const { res, homeDir, tmpDir, usrLocalBinDir, untrustedMarker, downloadMeta, sudoLogPath } =
				runInstaller({
					os,
					arch,
					uid,
					withSudo,
					rewriteUsrLocalBin: true,
					writableUsrLocalBin
				});

			expect(res.status).toBe(0);
			expect(downloadMeta).not.toBeNull();
			expect(downloadMeta!.parentMode).toBe(0o700);
			expect(existsSync(downloadMeta!.parentDir)).toBe(false);
			expect(readdirSync(tmpDir)).toEqual([]);
			expect(existsSync(untrustedMarker)).toBe(false);
			expect(res.stdout).toContain('evidence v0.9.9-test');
			expect(existsSync(sudoLogPath)).toBe(withSudo);

			const expectedDir =
				writableUsrLocalBin || uid === 0 || withSudo
					? usrLocalBinDir
					: join(homeDir, '.local', 'bin');
			expect(existsSync(join(expectedDir, 'evidence'))).toBe(true);
			expect(lstatSync(join(expectedDir, 'evd')).isSymbolicLink()).toBe(true);
		}
	);

	it('uses a random temporary download filename in install.ps1 instead of PID', () => {
		const ps1 = readFileSync(INSTALL_PS1_PATH, 'utf-8');
		expect(ps1).not.toContain('evidence-download-$PID');
		expect(ps1).toContain('[System.IO.Path]::GetRandomFileName()');
	});
});
