// Types mirror API.md + prompts/_shared/schemas.md. Kept in one place so views
// and the client stay in sync with the frozen contract.

// ── doctor ──
export interface ToolStatus { ok: boolean; version: string | null; hint?: string; }
export interface Doctor { claude: ToolStatus; typst: ToolStatus; }

// ── workspace tree ──
export interface ResumeNode {
  version: number;
  parent: number | null;
  reason: string;      // "upload" | "post-deep-dive" | "tailor:<slug>" | ...
  created: string;
  hasChanges: boolean;
}
export type JdStage = 'tailored' | 'applied' | 'shortlisted' | 'rejected';
export interface JdNode {
  slug: string;
  stage: JdStage;
  company: string;
  role: string;
  fit: number | null;
}
export interface ScoreNode { resumeVersion: number; overall: number; }
export type FitRecommend = 'pursue' | 'maybe' | 'skip';
export interface JobNode {
  id: string;
  title: string;
  company: string | null;
  url: string;
  source: string | null;          // greenhouse | lever | ashby
  location: string | null;
  department: string | null;
  updatedAt: string | null;
  fit_score: number | null;       // set by the fit action
  recommend?: FitRecommend | null;
  pursued_slug: string | null;    // set once promoted into the JD flow
  discovered: string | null;
}
export interface LastSearch {
  at: string;
  matched?: number;
  boardsSearched?: number;
  boardsFailed?: number;
  keywords?: string[];
  locations?: string[];
}
export interface WorkspaceTree {
  resumes: ResumeNode[];
  jds: JdNode[];
  scores: ScoreNode[];
  jobs: JobNode[];
  hasProfile?: boolean;
  lastSearch?: LastSearch | null;
}

// ── market profiles (data/market/*.yaml, mined from real JDs) ──
export type ReqTier = 'table-stakes' | 'common' | 'differentiator';
export interface MarketRequirement {
  name: string;
  kind: string;          // skill | competency | domain | seniority | credential
  frequency: number | null;
  pct: number | null;
  tier: ReqTier;
  variants: string[];
  example: string;
}
export interface MarketProfile {
  role: string;
  role_id: string;
  mined: { postings_analyzed?: number; sources?: string[]; note?: string } | null;
  seniority: { typical_years?: string; scope_signals?: string[] } | null;
  requirements: MarketRequirement[];
  table_stakes: string[];
  differentiators: string[];
  missing_from_resume_hints: string[];
}
export interface MarketSummary {
  roleId: string;
  role: string;
  postingsAnalyzed: number | null;
  requirements: number;
}

// ── customization (data/*.yaml) ──
export type BoardProvider = 'greenhouse' | 'lever' | 'ashby' | 'amazon';
export interface Board { provider: BoardProvider; token: string; company: string; }
export interface CatalogCompany { name: string; provider: BoardProvider; token: string; category: string; }
export interface Preferences {
  search: { keywords: string[]; locations: string[] };
  default_rubric: string;
}
export interface AppConfig { boards: Board[]; preferences: Preferences; catalog: CatalogCompany[]; }

// ── people/profiles (each an isolated workspace) ──
export interface ProfileStats { resumes: number; hasProfile: boolean; scored: boolean; }
export interface ProfileInfo { id: string; name: string; created?: string; stats?: ProfileStats; }
export interface ProfilesState { active: string; profiles: ProfileInfo[]; }

// ── scoring targets (rubrics/*.yaml role profiles) ──
export interface RubricInfo {
  id: string;        // file stem, e.g. "data-analyst"
  label: string;     // display name, e.g. "Data Analyst"
  persona: string;   // one-line who-this-is-for
}

// ── score machine block (schemas.md) ──
export interface ScoreDimension {
  id: string;
  label?: string;   // human name enriched from the rubric at score time
  score: number;
  max: number;
  evidence: string;
  fix: string;
}
export interface ScoreMachine {
  kind: 'score';
  resume_version: number;
  overall: number;
  verdict_voice: string;
  dimensions: ScoreDimension[];
  top_fixes: string[];
  red_flags: string[];
  ask_placeholders: number;
}
export interface ScoreDoc { machine: ScoreMachine; markdown: string; }

// ── analysis machine block ──
export type MustHaveStatus = 'met' | 'partial' | 'missing';
export interface MustHave { requirement: string; status: MustHaveStatus; evidence?: string; }
export interface AnalysisMachine {
  kind: 'analysis';
  jd_slug: string;
  fit_score: number;
  must_haves: MustHave[];
  missing_signals: string[];
  gaps_to_close: string[];
  tailored_resume_version: number | null;
}

// ── changes.md (why-diff) ──
export interface DiffEntry {
  title?: string;
  before: string;
  after: string;
  why: string;
  source: string;
  hasAsk: boolean;
}

// ── jd detail ──
export interface JdDetail {
  jd: string;                       // raw jd.md
  analysis: string | null;          // analysis.md body
  machine: AnalysisMachine | null;  // parsed machine block
  coverNote: string | null;
  screeningAnswers: string | null;
  application: string | null;       // apply-prep packet (submit-ready)
  status: JdStatus;
}
export interface JdStatus {
  stage: JdStage;
  company?: string;
  role?: string;
  created?: string;
  tailored_resume?: number | null;
  dates?: Partial<Record<JdStage, string | null>>;
}

// ── fit machine block (jobs/<id>/fit.md) ──
export interface FitMachine {
  kind: 'fit';
  job_id: string;
  fit_score: number;
  recommend: FitRecommend;
  seniority_alignment?: 'on-target' | 'stretch' | 'out-of-range';
  must_haves: MustHave[];
  blockers?: string[];
  why?: string;
}
export interface JobDetail {
  jd: string | null;
  fit: { body: string; machine: FitMachine | null; raw: string } | null;
}

// ── SSE ──
export interface SseProgress { message: string; }
export interface SseToken { text: string; }
export interface SseDone { wrote?: string[]; result?: unknown; [k: string]: unknown; }
export interface SseError { message: string; fallback: string; }

export interface ActionHandlers {
  onProgress?: (p: SseProgress) => void;
  onToken?: (t: SseToken) => void;
  onDone?: (d: SseDone) => void;
  onError?: (e: SseError) => void;
}
