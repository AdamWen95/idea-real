export type WorkspaceView =
  "projects" | "studio" | "settings" | "sandbox" | "director" | "production";
export function Sidebar({
  view,
  onNavigate,
}: {
  view: WorkspaceView;
  onNavigate: (view: WorkspaceView) => void;
}) {
  return (
    <aside className="sidebar">
      <a
        href="#"
        className="brand"
        onClick={(e) => {
          e.preventDefault();
          onNavigate("projects");
        }}
      >
        <span className="brand-mark">▱</span>
        <span>
          IdeaReel<small>想法，逐帧成片</small>
        </span>
      </a>
      <div className="nav-label">创作空间</div>
      <nav>
        <button className={view==='production'?'active':''} onClick={()=>onNavigate('production')}><span>▶</span>AI 导演 · 整片制作</button>
        <button
          className={view === "director" ? "active" : ""}
          onClick={() => onNavigate("director")}
        >
          <span>◈</span>导演记录（高级）
        </button>
        <button
          className={view === "projects" || view === "studio" ? "active" : ""}
          onClick={() => onNavigate("projects")}
        >
          <span>▦</span>我的项目
        </button>
        <button
          className={view === "settings" ? "active" : ""}
          onClick={() => onNavigate("settings")}
        >
          <span>⚙</span>服务设置
        </button>
        <button
          className={view === "sandbox" ? "active" : ""}
          onClick={() => onNavigate("sandbox")}
        >
          <span>◇</span>隔离绘图
        </button>
      </nav>
      <div className="sidebar-bottom">
        <span className="local-dot" />
        本地工作台
        <small>
          资料保存在这台电脑上
          <br />
          v0.7 · WINDOWS
        </small>
      </div>
    </aside>
  );
}

