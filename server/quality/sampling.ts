import type { QualityFrame } from '../../shared/quality.js';
export function visionFrames(frames:QualityFrame[],hash:(f:QualityFrame)=>string) {
  const seen=new Set<string>();
  const unique=frames.filter(f=>{const key=hash(f);if(seen.has(key))return false;seen.add(key);return true;});
  if(unique.length<=6)return unique;
  return Array.from({length:6},(_,i)=>unique[Math.round(i*(unique.length-1)/5)]);
}
