/**
 * What the device registration needs from the system: a machine id that survives reinstalling the
 * app (so a block cannot be shed that way), and on Linux the hardware model and OS version, which
 * the renderer's user-agent does not carry.
 */
import { ipcMain } from 'electron';
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import os from 'os';

/** Values that board vendors leave in DMI when they never filled it in. */
const PLACEHOLDER = /^(to be filled by o\.?e\.?m\.?|system (product name|manufacturer|version)|default string|not (applicable|specified)|none|unknown|o\.?e\.?m\.?)$/i;

function readText(path: string): string {
  try { return readFileSync(path, 'utf8').replace(/\0/g, '').trim(); } catch { return ''; }
}

function dmi(field: string): string {
  const value = readText(`/sys/class/dmi/id/${field}`);
  return PLACEHOLDER.test(value) ? '' : value;
}

function linuxModel(): string {
  const vendor = dmi('sys_vendor');
  // Lenovo puts a part number in product_name and the readable name in product_version.
  const product = (/lenovo/i.test(vendor) && dmi('product_version')) || dmi('product_name') || dmi('board_name');
  if (product) return vendor && !product.startsWith(vendor) ? `${vendor} ${product}` : product;
  // ARM boards (Raspberry Pi and the like) have no DMI. Failing that, the CPU identifies it.
  return readText('/proc/device-tree/model') || os.cpus()[0]?.model?.trim() || `Linux ${os.arch()} PC`;
}

function linuxOsVersion(): string {
  const release = readText('/etc/os-release') || readText('/usr/lib/os-release');
  const pretty = release.match(/^PRETTY_NAME=(.*)$/m)?.[1]?.replace(/^["']|["']$/g, '').trim();
  return `${pretty || 'Linux'} (kernel ${os.release()})`;
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 5000, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

/** The identifier the operating system itself keeps for this computer. */
async function rawMachineId(): Promise<string> {
  if (process.platform === 'darwin') {
    const out = await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']);
    return out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)?.[1] ?? '';
  }
  if (process.platform === 'win32') {
    const reg = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    const out = await run(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']);
    return out.match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1] ?? '';
  }
  const id = readText('/etc/machine-id') || readText('/var/lib/dbus/machine-id');
  return /^[0-9a-f]{32}$/i.test(id) ? id : '';
}

/** Hashed, so the system's own identifier never leaves the computer. Null if unreadable. */
async function machineId(): Promise<string | null> {
  const raw = await rawMachineId();
  return raw ? createHash('sha256').update(`fantasyflix:${raw.toLowerCase()}`).digest('hex') : null;
}

export function setupDeviceInfoIPC() {
  ipcMain.handle('device:machineId', () => machineId());
  ipcMain.handle('device:linuxInfo', () => ({ model: linuxModel(), osVersion: linuxOsVersion() }));
}
