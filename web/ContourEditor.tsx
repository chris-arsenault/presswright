import React, { useEffect, useRef, useState } from "react";
import { draw } from "./engine";
import { type Point, ellipse, rectangle, trace } from "./contour";

export function ContourEditor({ frame, load, save }: any) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [points, set] = useState<Point[]>(frame?.contour || rectangle);
  const [error, fail] = useState(""),
    [drag, move] = useState(-1);
  const contourKey = JSON.stringify(frame?.contour ?? null);
  useEffect(() => {
    const parsed: Point[] | null = contourKey ? JSON.parse(contourKey) : null;
    set(
      Array.isArray(parsed) && parsed.length >= 3
        ? parsed.map(([x, y]) => [x, y] as Point)
        : rectangle,
    );
    move(-1);
    fail("");
  }, [frame?.owner, frame?.slot, frame?.asset, contourKey]);
  const width = 300,
    height = Math.max(
      60,
      Math.min(480, Math.round((frame.h / frame.w) * width)),
    );
  useEffect(() => {
    let live = true;
    const c = canvas.current!,
      ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, width, height);
    load(frame.asset)
      .then((img: any) => {
        if (live) {
          ctx.save();
          ctx.scale(width / frame.w, height / frame.h);
          draw(
            ctx,
            {
              ...frame,
              x: 0,
              y: 0,
              contour: null,
              grade: { ...frame.grade, opacity: 1 },
            },
            img,
          );
          ctx.restore();
        }
        img.close?.();
      })
      .catch(() => fail("Load artwork before tracing."));
    return () => {
      live = false;
    };
  }, [frame]);
  return (
    <details>
      <summary>Frame contour</summary>
      <p>
        Drag points to shape the frame. Double-click an edge to add a point.
        Right-click a point to remove it.
      </p>
      <div className="contour" style={{ aspectRatio: width + "/" + height }}>
        <canvas ref={canvas} width={width} height={height} />
        <svg
          viewBox={"0 0 " + width + " " + height}
          onPointerUp={() => move(-1)}
          onPointerCancel={() => move(-1)}
          onPointerMove={(e) => {
            if (drag < 0) return;
            const r = e.currentTarget.getBoundingClientRect(),
              clamp = (n: number) => Math.max(0, Math.min(1, n));
            set(
              points.map((p, i) =>
                i === drag
                  ? [
                      clamp((e.clientX - r.left) / r.width),
                      clamp((e.clientY - r.top) / r.height),
                    ]
                  : p,
              ),
            );
          }}
        >
          <polygon
            points={points
              .map(([x, y]) => [x * width, y * height].join(","))
              .join(" ")}
            fill="#dc8a251e"
            stroke="white"
            strokeWidth={2}
          />
          {points.map(([x, y], i) => {
            const [u, v] = points[(i + 1) % points.length];
            return (
              <line
                key={i}
                x1={x * width}
                y1={y * height}
                x2={u * width}
                y2={v * height}
                stroke="transparent"
                strokeWidth={10}
                onDoubleClick={() =>
                  set([
                    ...points.slice(0, i + 1),
                    [(x + u) / 2, (y + v) / 2],
                    ...points.slice(i + 1),
                  ])
                }
              />
            );
          })}
          {points.map(([x, y], i) => (
            <circle
              key={i}
              cx={x * width}
              cy={y * height}
              r={points.length > 30 ? 2 : 5}
              stroke="white"
              fill="#983d21"
              onContextMenu={(e) => {
                e.preventDefault();
                if (points.length > 3) set(points.filter((_, n) => n !== i));
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId);
                move(i);
              }}
            />
          ))}
        </svg>
      </div>
      <div className="actions">
        <button onClick={() => set(rectangle)}>Rectangle</button>
        <button onClick={() => set(ellipse())}>Oval</button>
        <button
          onClick={() => {
            try {
              set(
                trace(
                  canvas
                    .current!.getContext("2d")!
                    .getImageData(0, 0, width, height).data,
                  width,
                  height,
                ),
              );
              fail("");
            } catch (e: any) {
              fail(e.message);
            }
          }}
        >
          Trace alpha
        </button>
      </div>
      {error && <small>{error}</small>}
      <button className="primary" onClick={() => save({ contour: points })}>
        Apply clip & wrap
      </button>
      <button
        onClick={() => {
          set(rectangle);
          save({ contour: null });
        }}
      >
        Reset
      </button>
    </details>
  );
}
