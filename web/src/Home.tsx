import type { Project } from "../../shared/schema.js";
import { timeline } from "../../shared/domain.js";
import { clock } from "./Player.js";
export function Home({
  projects,
  busy,
  loading,
  onCreate,
  onOpen,
  onDirector,
}: {
  projects: Project[];
  busy: boolean;
  loading: boolean;
  onCreate: (example: boolean) => void;
  onOpen: (id: string) => void;
  onDirector: () => void;
}) {
  return (
    <main className="home">
      <div className="home-hero">
        <div>
          <div className="eyebrow">FROM AN IDEA TO A STORY</div>
          <h1>
            把值得分享的知识，
            <br />
            <span>变成看得懂的故事。</span>
          </h1>
          <p className="lead">
            整理想法，确认分镜，让图形和声音一起讲述。
            <br />
            从这里，开始你的下一条知识视频。
          </p>
          <div className="hero-actions">
            <button
              className="primary"
              disabled={busy || loading}
              onClick={onDirector}
            >
              ＋ 用 AI 导演制作视频
            </button>
            <button disabled={busy || loading} onClick={()=>onCreate(false)}>新建手工项目</button>
            <button disabled={busy || loading} onClick={() => onCreate(true)}>
              体验完整示例 ↗
            </button>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-label">一个清晰的想法</div>
          <div className="art-flow">
            <i />
            <span>→</span>
            <i />
            <span>→</span>
            <i />
          </div>
          <div className="art-bars">
            <b />
            <b />
            <b />
            <b />
            <b />
            <b />
            <b />
            <b />
            <b />
          </div>
          <span className="art-caption">想法 · 分镜 · 声音 · 影片</span>
        </div>
      </div>
      <div className="section-heading">
        <h2>
          我的项目 <span>{projects.length}</span>
        </h2>
        <span className="muted">最近编辑</span>
      </div>
      {loading ? (
        <div className="empty-state">正在打开创作空间…</div>
      ) : projects.length === 0 ? (
        <div className="empty-state">
          <span>▱</span>
          <h3>第一个故事，从一个问题开始</h3>
          <p>输入想法或导入资料。也可以打开离线示例，先看看完整的制作过程。</p>
        </div>
      ) : (
        <div className="project-grid">
          {projects.map((p) => (
            <button
              className="project-card"
              disabled={busy}
              key={p.id}
              onClick={() => onOpen(p.id)}
            >
              <div className="project-cover">
                <div className="project-title-cover">
                  <span>IDEAREEL</span>
                  <strong>{p.scenes[0].title}</strong>
                  <small>{p.scenes.length} 个分镜</small>
                </div>
                {p.example && <span className="example-tag">离线示例</span>}
              </div>
              <div className="project-info">
                <h3>{p.title}</h3>
                <p>
                  {p.scenes.length} 个分镜 <span>·</span>{" "}
                  {clock(
                    timeline(p.scenes).reduce((n, e) => n + e.duration, 0),
                  )}
                  <span>·</span>
                  {p.approved ? "分镜已确认" : "分镜草稿"}
                </p>
                <small>{new Date(p.updatedAt).toLocaleString("zh-CN")}</small>
              </div>
            </button>
          ))}
        </div>
      )}
    </main>
  );
}
