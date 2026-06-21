export type ErrorType = "grammar" | "vocabulary" | "fluency" | "pronunciation" | "structure" | "none";
export type Severity = "minor" | "moderate" | "critical" | "none";

export interface CorrectionItem {
  original_text: string;
  corrected_text: string;
  error_type: ErrorType;
  explanation: string;
  severity: Severity;
}

export interface WSMessage {
  type: string;
  data?: any;
  text?: string;
  is_final?: boolean;
  message?: string;
}

export interface ConversationTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  isInterim?: boolean;
}
