import { access } from 'fs/promises';
import path from 'path';
import os from 'os';
import type { AnthropicToolInput, EscalationAction, InterceptorResult, RiskLevel } from '../types.js';

function resolvePath(p: string): string {
  return path.resolve(p.replace(/^~/, os.homedir()));
}

function getPathScore(filePath: string): number {
  const resolved = resolvePath(filePath);
  const home = os.homedir();

  // Check raw path for Unix system dirs (these don't resolve meaningfully on Windows)
  if (
    /^\/etc\/|^\/usr\/|^\/bin\/|^\/sbin\/|^\/boot\//.test(filePath) ||
    /^[A-Z]:\\Windows\\/i.test(resolved)
  ) {
    return 4;
  }

  if (/[/\\]\.(ssh|aws|gnupg)([/\\]|$)/.test(resolved) || /\.env$/.test(resolved)) {
    return 3;
  }

  if (resolved.startsWith(home)) {
    const rel = path.relative(home, resolved);
    const parts = rel.split(path.sep);
    if (parts.length === 1 && parts[0].startsWith('.')) {
      return 2;
    }
  }

  return 1;
}

async function getOperationScore(toolName: string, filePath: string): Promise<number> {
  if (toolName !== 'write_file') return 1;
  try {
    await access(resolvePath(filePath));
    return 4; // file exists — overwrite
  } catch {
    return 2; // file absent — create
  }
}

function toRiskLevel(score: number): RiskLevel {
  if (score <= 3) return 'low';
  if (score <= 6) return 'medium';
  if (score <= 9) return 'high';
  return 'critical';
}

function toAction(level: RiskLevel): EscalationAction {
  const map: Record<RiskLevel, EscalationAction> = {
    low: 'notify',
    medium: 'fallback',
    high: 'human',
    critical: 'halt',
  };
  return map[level];
}

export async function scoreRisk(
  toolName: string,
  input: AnthropicToolInput,
): Promise<InterceptorResult> {
  const operationScore = await getOperationScore(toolName, input.path);
  const pathScore = getPathScore(input.path);
  const combinedScore = operationScore * pathScore;
  const riskLevel = toRiskLevel(combinedScore);
  return { riskLevel, action: toAction(riskLevel), operationScore, pathScore, combinedScore };
}
