"use client";

import { useState } from "react";
import Image from "next/image";

export function StoryMiniCode({ id }: { id: string }) {
  const [loaded, setLoaded] = useState(false);
  const url = '/api/public/stories/' + encodeURIComponent(id) + '/mini-code';
  return (
    <figure className={loaded ? "mt-12 grid justify-items-center gap-3 text-center" : "h-0 overflow-hidden"} aria-hidden={!loaded}>
      <Image unoptimized loading="eager" src={url} alt="这篇故事的微信小程序码" width={168} height={168}
        onLoad={() => setLoaded(true)} onError={() => setLoaded(false)} />
      <figcaption>
        <strong className="display-serif text-lg">酥酥成长时光机</strong>
        <p className="mt-1 text-sm text-[#575550]">用微信扫码或长按识别，打开这篇故事</p>
      </figcaption>
    </figure>
  );
}
