import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export interface CrashAnalysis {
  summary: string;
  suspectedMods: string[];
}

export interface ParsedJvmArgs {
  xmsMb: number | null;
  xmxMb: number | null;
  preset: 'aikar' | 'zgc' | 'custom';
}

export function analyzeCrashReport(content: string): CrashAnalysis {
  const lines = content.split(/\r?\n/);
  let descLine = '';
  let exceptionLine = '';
  const suspected = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!descLine && line.startsWith('Description:')) {
      descLine = line.replace(/^Description:\s*/i, '').trim();
    }
    if (
      !exceptionLine &&
      /^(?:java|net|com|org|io|cpw|me)\.[a-zA-Z0-9_$.]+(?:Exception|Error)(?::.*)?$/.test(line)
    ) {
      exceptionLine = line.slice(0, 180);
    }

    // Fabric / Quilt / Forge crash headers
    const suspectedMatch = /Suspected Mods?:\s*(.+)$/i.exec(line);
    if (suspectedMatch?.[1]) {
      for (const token of suspectedMatch[1].split(/[,;]+/)) {
        const clean = token.trim();
        if (clean && !/^none$/i.test(clean) && !/^minecraft$/i.test(clean)) {
          suspected.add(clean.slice(0, 80));
        }
      }
    }

    // Forge mod table errored states (ex: "| LCHIJE | badmod | ...")
    const forgeModError = /\|\s*[A-Z]*E[A-Z]*\s*\|\s*([a-zA-Z0-9_.-]{2,48})\s*\|/.exec(line);
    if (forgeModError?.[1] && !/^(minecraft|forge|mcp|fml)$/i.test(forgeModError[1])) {
      suspected.add(forgeModError[1]);
    }

    // Caused by / mixin target hints
    const mixinMatch = /from mod\s+([a-zA-Z0-9_.-]{2,48})/i.exec(line);
    if (mixinMatch?.[1] && !/^(minecraft|forge|fabricloader)$/i.test(mixinMatch[1])) {
      suspected.add(mixinMatch[1]);
    }
  }

  const summary =
    [descLine, exceptionLine].filter(Boolean).join(' — ').slice(0, 240) ||
    'Relatório de crash registrado pelo servidor.';

  return {
    summary,
    suspectedMods: Array.from(suspected).slice(0, 12),
  };
}

function parseMemoryFlagToMb(rawVal: string): number | null {
  const match = /^(\d+)([kmgKMG])?$/.exec(rawVal.trim());
  if (!match?.[1]) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (match[2] ?? 'm').toLowerCase();
  if (unit === 'g') return num * 1024;
  if (unit === 'k') return Math.max(1, Math.round(num / 1024));
  return num;
}

export function parseJvmArgs(rawArgs: string): ParsedJvmArgs {
  let xmsMb: number | null = null;
  let xmxMb: number | null = null;

  const activeTokens = rawArgs
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'))
    .join(' ')
    .split(/\s+/);

  for (const token of activeTokens) {
    if (token.startsWith('-Xms')) {
      xmsMb = parseMemoryFlagToMb(token.slice(4));
    } else if (token.startsWith('-Xmx')) {
      xmxMb = parseMemoryFlagToMb(token.slice(4));
    }
  }

  const joined = activeTokens.join(' ');
  let preset: 'aikar' | 'zgc' | 'custom' = 'custom';
  if (joined.includes('-XX:+UseZGC')) {
    preset = 'zgc';
  } else if (
    joined.includes('-XX:+UseG1GC') &&
    joined.includes('G1NewSizePercent') &&
    joined.includes('G1ReservePercent')
  ) {
    preset = 'aikar';
  }

  return { xmsMb, xmxMb, preset };
}

export function buildAikarFlags(ramMb: number): string {
  const safeMb = Math.max(1024, Math.min(65536, Math.round(ramMb)));
  const highMem = safeMb >= 12 * 1024;
  const lines = [
    '# Aikar Flags otimizadas (geradas pelo VM Control)',
    `-Xms${safeMb}M`,
    `-Xmx${safeMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    `-XX:G1NewSizePercent=${highMem ? 40 : 30}`,
    `-XX:G1MaxNewSizePercent=${highMem ? 50 : 40}`,
    `-XX:G1HeapRegionSize=${highMem ? '16M' : '8M'}`,
    `-XX:G1ReservePercent=${highMem ? 15 : 20}`,
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    `-XX:InitiatingHeapOccupancyPercent=${highMem ? 20 : 15}`,
    '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
    '-XX:MaxTenuringThreshold=1',
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Tenta detectar automaticamente o Loader (forge/neoforge/fabric/paper/vanilla)
 * e a versão do Minecraft a partir da pasta do servidor.
 */
export async function detectServerLoaderAndVersion(serverDir: string): Promise<{
  loader: string | null;
  mcVersion: string | null;
}> {
  if (!fs.existsSync(serverDir)) {
    return { loader: null, mcVersion: null };
  }

  let loader: string | null = null;
  let mcVersion: string | null = null;

  try {
    const entries = await fsp.readdir(serverDir);
    const lowerEntries = entries.map((e) => e.toLowerCase());

    if (fs.existsSync(path.join(serverDir, 'libraries', 'net', 'neoforged'))) {
      loader = 'neoforge';
    } else if (fs.existsSync(path.join(serverDir, 'libraries', 'net', 'minecraftforge'))) {
      loader = 'forge';
    } else if (
      fs.existsSync(path.join(serverDir, '.fabric')) ||
      lowerEntries.some((e) => e.includes('fabric'))
    ) {
      loader = 'fabric';
    } else if (
      fs.existsSync(path.join(serverDir, 'config', 'paper-global.yml')) ||
      lowerEntries.some((e) => e.startsWith('paper-'))
    ) {
      loader = 'paper';
    } else if (fs.existsSync(path.join(serverDir, 'mods'))) {
      loader = 'forge';
    }

    // Tenta extrair versão de libraries/net/neoforged/neoforge/<ver> (ex: 21.1.x -> MC 1.21.1)
    const neoforgeDir = path.join(serverDir, 'libraries', 'net', 'neoforged', 'neoforge');
    if (fs.existsSync(neoforgeDir)) {
      const vers = await fsp.readdir(neoforgeDir);
      const match = vers.map((v) => /^(\d+\.\d+)(?:\.\d+)?/.exec(v)).find(Boolean);
      if (match?.[1]) mcVersion = `1.${match[1]}`;
    }

    // Tenta extrair versão de libraries/net/minecraftforge/forge/<mc>-<forge>
    const forgeDir = path.join(serverDir, 'libraries', 'net', 'minecraftforge', 'forge');
    if (!mcVersion && fs.existsSync(forgeDir)) {
      const vers = await fsp.readdir(forgeDir);
      const match = vers.map((v) => /^(\d+\.\d+(?:\.\d+)?)-/.exec(v)).find(Boolean);
      if (match?.[1]) mcVersion = match[1];
    }

    // Tenta extrair de .fabric/remappedJars/minecraft-<ver>
    if (!mcVersion) {
      const fabricJars = path.join(serverDir, '.fabric', 'remappedJars');
      if (fs.existsSync(fabricJars)) {
        const dirs = await fsp.readdir(fabricJars);
        const match = dirs.map((d) => /minecraft-(\d+\.\d+(?:\.\d+)?)/.exec(d)).find(Boolean);
        if (match?.[1]) mcVersion = match[1];
      }
    }

    // Tenta extrair de version_history.json (Paper/Purpur)
    if (!mcVersion) {
      const vhPath = path.join(serverDir, 'version_history.json');
      if (fs.existsSync(vhPath)) {
        const raw = await fsp.readFile(vhPath, 'utf8');
        const match = /MC:\s*(\d+\.\d+(?:\.\d+)?)/i.exec(raw);
        if (match?.[1]) mcVersion = match[1];
      }
    }

    // Fallback: extrai versão de nomes de JAR na raiz ou início de logs/latest.log
    if (!mcVersion) {
      for (const name of entries) {
        const m = /(?:minecraft_server|server|paper|forge|fabric|neoforge)[-_.](\d+\.\d+(?:\.\d+)?)/i.exec(name);
        if (m?.[1]) {
          mcVersion = m[1];
          break;
        }
      }
    }

    if (!mcVersion) {
      const latestLog = path.join(serverDir, 'logs', 'latest.log');
      if (fs.existsSync(latestLog)) {
        const fd = await fsp.open(latestLog, 'r');
        try {
          const buf = Buffer.alloc(16 * 1024);
          const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
          const snippet = buf.subarray(0, bytesRead).toString('utf8');
          const m = /Starting minecraft server version\s+(\d+\.\d+(?:\.\d+)?)/i.exec(snippet);
          if (m?.[1]) mcVersion = m[1];
        } finally {
          await fd.close();
        }
      }
    }
  } catch {
    // degradação graciosa
  }

  return { loader, mcVersion };
}
