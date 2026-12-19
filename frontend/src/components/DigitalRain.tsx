import { useEffect, useRef } from "react";

const GLYPHS = "01アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワンｦｧｨｩｪｫｬｭｮｯ";

// 门户背景数字雨：低透明度、限帧、页面隐藏时暂停；prefers-reduced-motion 下完全不渲染动画。
export function DigitalRain({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const surface: HTMLCanvasElement = canvas;
    const drawing: CanvasRenderingContext2D = ctx;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");

    let frame = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    let columns = 0;
    let fontSize = 14;
    let drops: number[] = [];

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      surface.width = Math.floor(width * ratio);
      surface.height = Math.floor(height * ratio);
      surface.style.width = `${width}px`;
      surface.style.height = `${height}px`;
      drawing.setTransform(ratio, 0, 0, ratio, 0, 0);
      fontSize = width < 640 ? 12 : 14;
      columns = Math.ceil(width / (fontSize * 1.9));
      drops = Array.from({ length: columns }, () => Math.random() * (height / fontSize));
    }

    function draw(time: number) {
      frame = window.requestAnimationFrame(draw);
      if (time - last < 55) return;
      last = time;
      // 用目的地擦除做拖尾：保留透明背景，同时形成连续下落的残影。
      drawing.globalCompositeOperation = "destination-out";
      drawing.fillStyle = "rgba(0,0,0,0.09)";
      drawing.fillRect(0, 0, width, height);
      drawing.globalCompositeOperation = "source-over";
      drawing.font = `${fontSize}px "JetBrains Mono", "SFMono-Regular", Consolas, monospace`;
      drawing.textBaseline = "top";
      for (let column = 0; column < columns; column += 1) {
        const x = column * fontSize * 1.9;
        const y = drops[column] * fontSize;
        if (y > 0 && y < height) {
          drawing.fillStyle = column % 9 === 0 ? "rgba(214,96,108,0.62)" : "rgba(188,45,63,0.5)";
          drawing.fillText(GLYPHS[(column * 7 + Math.floor(drops[column])) % GLYPHS.length], x, y);
        }
        drops[column] += 0.55;
        if (drops[column] * fontSize > height && Math.random() > 0.975) {
          drops[column] = 0;
        }
      }
    }

    function start() {
      if (media.matches || frame) return;
      resize();
      frame = window.requestAnimationFrame(draw);
    }

    function stop() {
      window.cancelAnimationFrame(frame);
      frame = 0;
      drawing.clearRect(0, 0, width, height);
    }

    function onVisibility() {
      if (document.hidden) stop();
      else start();
    }

    function onMotionChange() {
      if (media.matches) stop();
      else start();
    }

    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    media.addEventListener("change", onMotionChange);
    return () => {
      stop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      media.removeEventListener("change", onMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
