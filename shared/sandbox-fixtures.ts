import type { SandboxInput } from "./sandbox.js";
export const sandboxFixtures: {
  id: "structure" | "comparison" | "process";
  title: string;
  description: string;
  input: SandboxInput;
}[] = [
  {
    id: "structure",
    title: "结构原理",
    description: "手写测试：逐层显示一个抽象装置，不代表真实产品结构。",
    input: {
      fixtureId: "structure",
      times: [0, 1, 2, 4],
      seed: 17,
      data: { title: "一个装置，如何分工协作？" },
      source: `export function render(draw, time, data) {
  draw.clear('#f5f1e9');
  draw.text(data.title, 140, 160, {size: 64, weight: 700});
  const parts = ['输入层', '处理层', '输出层'];
  parts.forEach((label, i) => {
    const p = draw.progress(time, i, 0.7);
    if (p === 0) return;
    draw.rect(260 + i * 470, 370 + (1-p)*80, 350, 260, {fill:['#84aaa5','#ecb087','#a6bbd0'][i]});
    draw.text(label, 320 + i * 470, 520 + (1-p)*80, {size: 46});
    if (i > 0) draw.line(170 + i * 470, 500, 240 + i * 470, 500);
  });
  draw.text('阶段一 · 手写样例 / 无模型调用', 140, 970, {size:28, color:'#697b82'});
}`,
    },
  },
  {
    id: "comparison",
    title: "数值对比",
    description: "测试数据 A=12、B=8，验证时间驱动数值图与字体。",
    input: {
      fixtureId: "comparison",
      times: [0, 1, 2, 4],
      seed: 17,
      data: { labels: ["方案 A", "方案 B"], values: [12, 8] },
      source: `export function render(draw, time, data) {
  draw.clear('#17232f');
  draw.text('让数据的差别，看得见', 140, 160, {size:64,color:'#f1eee6',weight:700});
  data.values.forEach((value, i) => {
    const p = draw.progress(time, i * 0.8, 2);
    const y = 370 + i * 190;
    draw.text(data.labels[i], 140, y+60, {size:42,color:'#f1eee6'});
    draw.rect(470, y, value * 85 * p, 95, {fill:i?'#7da9a3':'#ecb087'});
    draw.text(String(Math.round(value*p)), 500 + value * 85 * p, y+60, {size:46,color:'#f1eee6'});
  });
  draw.text('明确标注：测试夹具数值，不是实际业务数据', 140, 970, {size:28,color:'#a8b5bf'});
}`,
    },
  },
  {
    id: "process",
    title: "操作流程",
    description: "手写测试：从资料到表达的三步流程，逐步突出当前步骤。",
    input: {
      fixtureId: "process",
      times: [0, 1.5, 3, 4.5],
      seed: 17,
      data: { labels: ["整理资料", "建立分镜", "清晰表达"] },
      source: `export function render(draw, time, data) {
  draw.clear('#f5f1e9');
  draw.text('把一个想法，变成清晰表达', 140, 160, {size:64,weight:700});
  data.labels.forEach((label,i) => {
    const x = 350+i*600;
    if (i<2) draw.line(x+90,490,x+510,490,{color:'#b9c8c7'});
    const active = time >= i*1.5;
    draw.circle(x,490,80,{fill:active?'#d57850':'#d6ddda'});
    draw.text(String(i+1),x-20,510,{size:54,color:active?'#fff':'#697b82'});
    draw.text(label,x-105,670,{size:42});
  });
  draw.text('任意跳转到同一时间，应得到同一张画面',140,970,{size:28,color:'#697b82'});
}`,
    },
  },
];
