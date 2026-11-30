// The checker describes the public drawing contract; execution still requires Docker.
export const sdkTypes = `
type Paint={fill?:string;stroke?:string;width?:number;radius?:number;bounds?:{x:number;y:number;width:number;height:number}};
type TextOptions={size?:number;weight?:number;color?:string;align?:'left'|'center'|'right';fontFamily?:string;lineHeight?:number;maxLines?:number;background?:string;padding?:number};
type XY={x:number;y:number};
interface Drawing {
 size:{width:number;height:number};
 theme:{colors:{background:string;ink:string;muted:string;accent:string;secondary:string;panel:string;line:string};fontFamily:string;monoFamily:string;fontSize:number;headingSize:number;lineWidth:number;radius:number;spacing:number};
 clear(color?:string):void;
 text(text:string,x:number,y:number,opts?:TextOptions):void;
 paragraph(text:string,x:number,y:number,width:number,opts?:TextOptions):any;
 code(text:string,x:number,y:number,width:number,opts?:TextOptions):any;
 formula(expression:any,x:number,y:number,opts?:TextOptions):any;
 rect(x:number,y:number,w:number,h:number,opts?:Paint):void;
 circle(x:number,y:number,r:number,opts?:Paint):void;
 line(x1:number,y1:number,x2:number,y2:number,opts?:{color?:string;width?:number}):void;
 connector(x1:number,y1:number,x2:number,y2:number,opts?:{color?:string;width?:number;headSize?:number}):void;
 path(source:string,opts?:Paint):void;
 image(id:string,x:number,y:number,w:number,h:number,opts?:{fit?:'contain'|'cover'}):void;
 chart(kind:'bar'|'line',data:{label:string;value:number;color?:string}[],x:number,y:number,w:number,h:number,opts?:{progress?:number;labelSize?:number}):void;
 group(transform:{x?:number;y?:number;scale?:number;rotate?:number;opacity?:number},draw:()=>void):void;
 clip(rect:{x:number;y:number;width:number;height:number},draw:()=>void):void;
 camera(camera:{x?:number;y?:number;zoom?:number},draw:()=>void):void;
 element(meta:{id:string;role?:'content'|'decoration';allowOverlap?:boolean;allowClip?:boolean;reason?:string},draw:()=>void):void;
 component(name:string,props?:any):void;
 progress(t:number,start:number,duration:number):number; random():number;
 cue(id:string):{start:number;end:number;text:string};
 cueStart(id:string,offset?:number):number; cueEnd(id:string,offset?:number):number;
 cueProgress(id:string,startOffset?:number,endOffset?:number):number;
 action(id:string):{enabled:boolean;progress:number;started:boolean;active:boolean;complete:boolean;start:number;end:number;startFrame:number;endFrame:number};
 reveal(id:string,draw:()=>void):void; highlight(id:string,draw:()=>void):void;
 move(id:string,from:XY,to:XY,draw:()=>void):void;
 drawLine(id:string,x1:number,y1:number,x2:number,y2:number,opts?:{color?:string;width?:number}):void;
 count(id:string,from:number,to:number,opts?:{integer?:boolean}):number;
 focus(id:string,from:XY&{zoom:number},to:XY&{zoom:number},draw:()=>void):void;
 transition(id:string,draw:()=>void):void;
}
`;
