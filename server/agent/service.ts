import { randomUUID } from "node:crypto";
import {
  CreateDirector,
  DirectorBudget,
  type DirectorRun,
} from "../../shared/director.js";
import { DirectorRecords } from "./records.js";
import { directorConfig } from "./config.js";
import { directorPrompt } from "./tools.js";
import {
  directorRequest,
  persistResponse,
  type RequestPorts,
} from "./request.js";
import { DirectorChildren, type ChildPorts } from "./children.js";
import { applyTool, parseTool, references } from "./operations.js";
import { AppError, UncertainError } from "../errors.js";
import type { Store } from "../store.js";
import { guideForNarration, retryNarrationError } from "./timing.js";
import { directorContext } from "./context.js";
import { inspectCode } from '../quality/code.js';
const terminal = (r: DirectorRun) =>
  ["completed", "cancelled", "stale"].includes(r.status);
export class DirectorService {
  readonly records: DirectorRecords;
  private children: DirectorChildren;
  maxParallel = 1;
  private active = new Map<string, {
    id: string;
    abort: AbortController;
    promise: Promise<void>;
  }>();
  private stopping = false;
  constructor(
    readonly store: Store,
    private ports: RequestPorts & ChildPorts = {},
  ) {
    this.records = new DirectorRecords(store);
    this.children = new DirectorChildren(this.records, ports);
  }
  create(projectId: string, value: unknown, pipeline?:DirectorRun['pipeline']) {
    const input = CreateDirector.parse(value);
    const duplicate = this.records.byRequest(input.requestId);
    if (duplicate) {
      if (duplicate.projectId !== projectId)
        throw new AppError(409, "请求编号已被其他项目使用。");
      return duplicate;
    }
    const p = this.store.project(projectId);
    if (p.revision !== input.revision)
      throw new AppError(409, "项目已更新，请刷新。");
    if (
      input.fromApproved &&
      (!p.approved || p.scenes.some((s) => !s.narration.trim() || !s.audio))
    )
      throw new AppError(409, "请先确认分镜并完成旁白配音，再单独制作画面。");
    if (
      input.visualSceneIds &&
      (!input.fromApproved ||
        new Set(input.visualSceneIds).size !== input.visualSceneIds.length ||
        input.visualSceneIds.some((id) => !p.scenes.some((s) => s.id === id)))
    )
      throw new AppError(400, "重做画面的范围无效。");
    if (p.speech.mode !== "local" && !input.fromApproved && !pipeline)
      throw new AppError(
        400,
        "请从 AI 导演整片入口新建创作，在统一预算中授权云端配音。",
      );
    if (new Set(input.brief.assetIds).size !== input.brief.assetIds.length)
      throw new AppError(400, "所选资料不能重复。");
    const materials = input.brief.assetIds.map((id) => {
      const {
        id: assetId,
        name,
        kind,
        pages,
      } = this.store.asset(id, projectId);
      if (kind === "audio")
        throw new AppError(400, "音频不能作为导演资料输入。");
      return { id: assetId, name, kind, pages };
    });
    if (JSON.stringify(materials).length + p.idea.length > 100000)
      throw new AppError(400, "选中资料与想法合计超过 10 万字符，请拆分。");
    const now = new Date().toISOString();
    const r: DirectorRun = {
      pipeline,
      id: randomUUID(),
      requestId: input.requestId,
      projectId,
      projectRevision: p.revision,
      version: 1,
      status: "ready",
      phase: "storyboard",
      brief: input.brief,
      budget: input.budget,
      idea: p.idea,
      materials,
      ...directorConfig(this.store),
      messages: [
        { role: "system", content: directorPrompt },
        {
          role: "user",
          content: JSON.stringify({
            brief: input.brief,
            idea: p.idea,
            materials: materials.map(({ pages, ...a }) => ({
              ...a,
              pages: pages.map((x) => x.page),
            })),
          }),
        },
      ],
      message: "创作简报已保存；开始后将在授权次数内调用所配置模型。",
      createdAt: now,
      updatedAt: now,
      programs: [],
      timingEnabled: true,
      animationRequired: true,
    };
    if(pipeline) r.messages.push({role:'system',content:pipeline.mode==='planning'?'整片编排模式：负责分镜、确认后旁白和整片 FilmKit。提交 FilmKit 后编排器会自动制作各页，不要编写页面。分镜保持5至8页，明确开场问题和末页结论，主题图解至少安排一次镜头聚焦。':'单页作者模式：只制作 visualSceneIds 指定的一页。只需 submit_scene 一次，编排器自动隔离检查、质检修复和接纳；不要请求预览或接纳，不要更改 FilmKit。严格使用已提供的真实 Cue ID，文字避开字幕区且字号不低于24，保持内容清晰。'});
    this.records.transaction(() => {
      if (input.fromApproved) {
        r.phase = "visuals";
        r.timingEnabled = false;
        r.visualSceneIds = input.visualSceneIds ?? p.scenes.map((s) => s.id);
        r.proposal = {
          id: randomUUID(),
          summary: "复用工作台已确认的分镜、旁白与本地配音。",
          scenes: p.scenes,
        };
        r.approvedProposalId = r.proposal.id;
        r.message =
          "已保存画面制作要求，继续后仅制作所选页面，已有旁白和配音保留。";
        r.messages.push({
          role: "user",
          content: JSON.stringify({
            approvedProjectRevision: p.revision,
            visualSceneIds: r.visualSceneIds,
            instruction:
              "仅制作这些页面的画面。保留其他页与配音；局部重做复用当前FilmKit，不修改整片约定。",
          }),
        });
      }
      this.records.insert(r);
      this.records.event(r.id, "created", r.message);
    });
    return r;
  }
  approve(id: string, version: number, proposalId: string) {
    return this.records.transaction(() => {
      const r = this.records.check(id, version);
      if (r.status !== "awaiting_approval" || r.proposal?.id !== proposalId)
        throw new AppError(409, "提案已变化或不在待确认状态。");
      this.projectCheck(r);
      references(this.records, r, r.proposal.scenes);
      const p = this.store.project(r.projectId);
      const next = this.store.replace(
        { ...p, approved: true, scenes: r.proposal.scenes },
        r.projectRevision,
      );
      const saved = this.records.save({
        ...r,
        projectRevision: next.revision,
        status: "ready",
        phase: "narration",
        approvedProposalId: proposalId,
        speechJobId: undefined,
        narrationGuide: undefined,
        timingCheckedJobId: undefined,
        timingRepairs: 0,
        message: "该版本分镜已确认，继续后自动制作旁白、配音与绘图预览。",
        messages: [
          ...r.messages,
          {
            role: "user",
            content: JSON.stringify({
              approvedProposalId: proposalId,
              scenes: next.scenes,
            }),
          },
        ],
      });
      this.records.event(
        id,
        "approval",
        `用户确认提案 ${proposalId}，项目 v${next.revision}。`,
      );
      return saved;
    });
  }
  revise(id: string, version: number, proposalId: string, message: string) {
    return this.records.transaction(() => {
      const r = this.records.check(id, version);
      if (r.status !== "awaiting_approval" || r.proposal?.id !== proposalId)
        throw new AppError(409, "待修改的提案版本已变化。");
      this.projectCheck(r);
      const next = this.records.save({
        ...r,
        status: "ready",
        phase: "storyboard",
        approvedProposalId: undefined,
        proposal: undefined,
        message: "修改要求已保存，继续后生成新提案，原提案不能再确认。",
        messages: [
          ...r.messages,
          {
            role: "user",
            content: JSON.stringify({
              rejectedProposalId: proposalId,
              instruction: message,
            }),
          },
        ],
      });
      this.records.event(id, "revision_request", message);
      return next;
    });
  }
  updateBudget(id: string, version: number, value: unknown) {
    const budget = DirectorBudget.parse(value);
    const r = this.records.check(id, version);
    if (r.status === "running" || terminal(r))
      throw new AppError(409, "请在任务暂停时修改授权额度。");
    if (budget.maxCalls < this.records.attempts(id).length)
      throw new AppError(400, "总额度不能小于已经发生的尝试次数。");
    return this.records.transaction(() => {
      const next = this.records.save({ ...r, budget });
      this.records.event(
        id,
        "budget",
        `用户将总调用上限设置为 ${budget.maxCalls} 次，每次最多 ${budget.maxOutputTokens} 输出 Token；原尝试记录保留。`,
      );
      return next;
    });
  }
  async start(
    id: string,
    version: number,
    options: { message?: string; acknowledgeUncertain?: boolean } = {},
  ) {
    if (this.stopping)
      throw new AppError(409, "已有导演步骤正在处理，请等待或暂停。");
    let r = this.records.check(id, version);
    if(this.active.size>=this.maxParallel||[...this.active.keys()].some(id=>{const other=this.records.get(id);return r.pipeline?.mode!=='page'||other.pipeline?.mode!=='page'||other.pipeline.parentId!==r.pipeline.parentId;}))throw new AppError(409,'已有导演步骤正在处理，请等待或暂停。');
    if (
      terminal(r) ||
      r.status === "running" ||
      r.status === "awaiting_approval"
    )
      throw new AppError(409, "此状态不能开始，请先处理待确认事项。");
    const unknown = this.records
      .attempts(id)
      .filter(
        (a) => ["started", "uncertain"].includes(a.status) && !a.acknowledgedAt,
      );
    if (unknown.length && !options.acknowledgeUncertain)
      throw new AppError(
        409,
        "上次请求可能已收费；请先核对服务记录，并明确确认继续发起新的请求。",
        "ACK_REQUIRED",
      );
    // A local job may have finished while the director was paused or offline.
    if (r.speechJobId) {
      const job = this.store.job(r.speechJobId);
      if (
        job.status === "completed" &&
        job.revision === r.projectRevision &&
        job.result?.revision === this.store.project(r.projectId).revision
      )
        r.projectRevision = Number(job.result.revision);
      if (["failed", "interrupted", "cancelled", "uncertain"].includes(job.status))
        r.speechJobId = undefined;
    }
    this.projectCheck(r);
    if (!this.records.attempts(id).length)
      Object.assign(r, directorConfig(this.store));
    if (
      this.store
        .jobs(r.projectId)
        .some(
          (j) =>
            ["queued", "running"].includes(j.status) && j.id !== r.speechJobId,
        )
    )
      throw new AppError(409, "该项目还有制作任务，请等待结束。");
    this.records.transaction(() => {
      for (const a of unknown)
        this.records.attempt({
          ...a,
          status: "uncertain",
          acknowledgedAt: new Date().toISOString(),
        });
      if (options.message?.trim())
        r.messages.push({ role: "user", content: options.message.trim() });
      r = this.records.save({
        ...r,
        status: "running",
        message: "导演开始处理，按已确认的版本与额度执行。",
      });
      this.records.event(
        id,
        "start",
        unknown.length
          ? "用户已核对不确定请求并授权继续；原请求仍保留结果不明状态。"
          : r.message,
      );
    });
    const abort = new AbortController();
    const active = { id, abort, promise: Promise.resolve() };
    this.active.set(id,active);
    active.promise = this.execute(id, abort.signal).finally(() => {
      this.active.delete(id);
    });
    return this.records.get(id);
  }
  pause(id: string, version: number, cancel = false) {
    const r = this.records.check(id, version);
    if (terminal(r)) throw new AppError(409, "导演任务已经结束。");
    const next = this.records.save({
      ...r,
      status: cancel ? "cancelled" : "paused",
      message: cancel
        ? "已取消导演运行；完成内容与调用记录保留。"
        : "已暂停安排后续步骤；正在执行的本地步骤可完成，外部请求需核对结果。",
    });
    this.active.get(id)?.abort.abort();
    if (cancel) this.children.cancel(r);
    this.records.event(id, cancel ? "cancel" : "pause", next.message);
    return next;
  }
  private projectCheck(r: DirectorRun) {
    if (this.store.project(r.projectId).revision !== r.projectRevision)
      throw new AppError(
        409,
        "项目版本已变化，原导演运行不能覆盖新编辑。",
        "REVISION_CONFLICT",
      );
  }
  async idle() {
    await Promise.all([...this.active.values()].map(a=>a.promise));
  }
  async stop() {
    this.stopping = true;
    for (const a of this.active.values()) {
      const r = this.records.get(a.id);
      if (r.status === "running") this.pause(r.id, r.version);
    }
    await this.idle();
  }
  private async execute(id: string, signal: AbortSignal) {
    try {
      while (true) {
        let r = this.children.check(id, signal);
        await this.children.speech(id, signal);
        if (this.records.get(id).status !== "running") return;
        r = this.children.check(id, signal);
        this.projectCheck(r);
        if (this.records.history(id).length > 150)
          throw new AppError(
            409,
            "本次任务步骤已达到安全上限，请审阅后另建任务。",
            "STEP_LIMIT",
          );
        if (!r.pending) {
          r = guideForNarration(this.records, r);
          const p = this.store.project(r.projectId);
          const response = await directorRequest(
            this.records,
            r,
            signal,
            this.ports,
            directorContext(this.records, r, p),
          );
          const accepted = persistResponse(this.records, id, response, signal);
          if (!accepted || accepted.status !== "running") return;
          r = accepted;
        }
        const call = r.pending!;
        try {
          const parsed = parseTool(r, call);
          if(r.pipeline?.mode==='page'&&parsed.name==='submit_scene'){
            const input=parsed.value as {source:string;assetIds:string[];components:string[]};const issues=await inspectCode(input.source,input.assetIds,input.components);
            if(issues.some(i=>i.severity==='error'))throw new AppError(400,'本页代码需要修正：'+issues.slice(0,6).map(i=>`第${i.line??'?'}行 ${i.message}`).join('；'),'PAGE_CODE_INVALID');
          }
          let preview: unknown;
          if (call.function.name === "request_preview")
            preview = await this.children.preview(id, call, signal);
          if (call.function.name === "submit_filmkit")
            preview = await this.children.kit(id, call, signal);
          this.records.transaction(() => {
            r = this.children.check(id, signal);
            this.projectCheck(r);
            const applied = preview
              ? { run: r, result: preview }
              : applyTool(this.records, r, call);
            if((r.pipeline?.mode==='planning'&&call.function.name==='submit_filmkit')||(r.pipeline?.mode==='page'&&call.function.name==='submit_scene')) Object.assign(applied.run,{status:'completed',phase:'done',message:r.pipeline.mode==='planning'?'分镜、配音与整片视觉约定已准备。':'页面草稿已交给整片质检。'});
            r = this.records.save({
              ...applied.run,
              pending: undefined,
              messages: [
                ...applied.run.messages,
                {
                  role: "tool",
                  tool_call_id: call.id,
                  content: JSON.stringify(applied.result),
                },
              ],
            });
            this.records.event(id, call.function.name, r.message);
          });
        } catch (e) {
          if (
            signal.aborted ||
            !(e instanceof AppError) ||
            ["REVISION_CONFLICT", "LOCAL_WAIT_TIMEOUT"].includes(e.code)
          )
            throw e;
          r = this.records.get(id);
          r = this.records.save(
            retryNarrationError(
              this.records,
              {
                ...r,
                pending: undefined,
                status: "awaiting_user",
                message: e.message,
                messages: [
                  ...r.messages,
                  {
                    role: "tool",
                    tool_call_id: call.id,
                    content: JSON.stringify({ error: e.message, code: e.code }),
                  },
                ],
              },
              e.code,
            ),
          );
          this.records.event(id, "tool_error", e.message);
          if(r.pipeline&&['TOOL_INVALID','PAGE_CODE_INVALID','VISUAL_ASSET_INVALID'].includes(e.code)&&this.records.history(id).filter(x=>x.kind==='tool_error').length<=2){r=this.records.save({...r,status:'running',message:'模型提交未满足约束，按具体字段或代码修订，最多两次。'});}
          if (r.status !== "running") return;
        }
        if (this.records.get(id).status !== "running") return;
      }
    } catch (e) {
      const r = this.records.get(id);
      const uncertain =
        e instanceof UncertainError ||
        this.records.attempts(id).some((a) => a.status === "started");
      if (r.status === "running" || (uncertain && r.status === "paused")) {
        const status = uncertain
          ? "uncertain"
          : e instanceof AppError && e.code === "REVISION_CONFLICT"
            ? "stale"
            : e instanceof AppError && e.code === "BUDGET_EXHAUSTED"
              ? "budget_exhausted"
              : "failed";
        this.records.save({
          ...r,
          status,
          message: uncertain
            ? "模型请求的结果未完整保存或连接中断，请先核对服务记录。"
            : e instanceof AppError
              ? e.message
              : "步骤中断，已完成内容保留。请检查本机环境后继续。",
        });
      }
      this.records.event(id, "stopped", this.records.get(id).message);
    }
  }
}
