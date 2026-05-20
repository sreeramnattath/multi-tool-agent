export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type EscalationAction = 'notify' | 'fallback' | 'human' | 'halt';

export interface ToolError {
  errorCategory:
    | 'FILE_NOT_FOUND'
    | 'PERMISSION_DENIED'
    | 'INVALID_PATH'
    | 'PATH_IS_DIRECTORY'
    | 'UNKNOWN';
  isRetryable: boolean;
  description: string;
}

export interface InterceptorResult {
  riskLevel: RiskLevel;
  action: EscalationAction;
  operationScore: number;
  pathScore: number;
  combinedScore: number;
}

export interface CriticalEscalationRecord {
  timestamp: string;
  tool: string;
  path: string;
  operationScore: number;
  pathScore: number;
  combinedScore: number;
  reason: string;
}

export interface AnthropicToolInput {
  path: string;
  content?: string;
  namePattern?: string;
  contentKeyword?: string;
}
