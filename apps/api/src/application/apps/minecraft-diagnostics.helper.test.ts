import { describe, expect, it } from 'vitest';
import {
  analyzeCrashReport,
  buildAikarFlags,
  parseJvmArgs,
} from './minecraft-diagnostics.helper.js';

describe('minecraft-diagnostics.helper', () => {
  it('analisa crash report e extrai exceção e mods suspeitos', () => {
    const sample = `---- Minecraft Crash Report ----
Time: 2026-12-10 22:01:00
Description: Exception in server tick loop

java.lang.NoSuchMethodError: 'void net.minecraft.world.level.Level.tick()'
\tat com.example.MixinTest (from mod create_flywheel)
Suspected Mods: create, flywheel, minecraft
| UCHE | broken_mod | 1.0.0 | broken_mod.jar |`;

    const analysis = analyzeCrashReport(sample);
    expect(analysis.summary).toContain('Exception in server tick loop');
    expect(analysis.summary).toContain('NoSuchMethodError');
    expect(analysis.suspectedMods).toContain('create');
    expect(analysis.suspectedMods).toContain('flywheel');
    expect(analysis.suspectedMods).toContain('broken_mod');
    expect(analysis.suspectedMods).not.toContain('minecraft');
  });

  it('gera Aikar Flags ajustadas para <12GB e >=12GB e faz parse correto de Xms/Xmx', () => {
    const flags8g = buildAikarFlags(8192);
    expect(flags8g).toContain('-Xms8192M');
    expect(flags8g).toContain('-Xmx8192M');
    expect(flags8g).toContain('-XX:G1NewSizePercent=30');

    const parsed8g = parseJvmArgs(flags8g);
    expect(parsed8g.xmsMb).toBe(8192);
    expect(parsed8g.xmxMb).toBe(8192);
    expect(parsed8g.preset).toBe('aikar');

    const flags14g = buildAikarFlags(14336);
    expect(flags14g).toContain('-XX:G1NewSizePercent=40');
    expect(flags14g).toContain('-XX:G1HeapRegionSize=16M');

    const parsedZgc = parseJvmArgs('-Xms6G\n-Xmx10G\n-XX:+UseZGC\n');
    expect(parsedZgc.xmsMb).toBe(6144);
    expect(parsedZgc.xmxMb).toBe(10240);
    expect(parsedZgc.preset).toBe('zgc');
  });
});
