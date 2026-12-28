/** A pessoa da ilustração, em coordenadas próprias: x = 0 no meio do rosto, queixo em y = 96. */
export function DeskPerson({ transform }: { transform: string }) {
  return (
    <g transform={transform} strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id="pessoa-cabelo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8c3122" />
          <stop offset="0.45" stopColor="#74261b" />
          <stop offset="1" stopColor="#5a1b14" />
        </linearGradient>
        <linearGradient id="pessoa-pele" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f8d0b0" />
          <stop offset="1" stopColor="#f0b993" />
        </linearGradient>
        <radialGradient id="pessoa-rubor">
          <stop offset="0" stopColor="#ea7468" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ea7468" stopOpacity="0" />
        </radialGradient>
        <pattern id="pessoa-xadrez" width="16" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 0h16v16H0z" fill="#fbd0da" />
          <path d="M0 0h8v16H0zM0 0h16v8H0z" fill="#ea7f98" opacity="0.55" />
          <path d="M0 0h8v8H0z" fill="#d95676" opacity="0.6" />
        </pattern>
        <clipPath id="pessoa-olhos">
          <path d="M-47-4C-42-17-24-20-14-3-22 6-39 7-47-4zM47-4C42-17 24-20 14-3 22 6 39 7 47-4z" />
        </clipPath>
      </defs>

      {/* cabelo de trás e pescoço */}
      <path
        d="M2-130C-60-132-94-90-94-20c0 70-6 130-20 196 60 26 166 26 226 0C100 110 96 50 96-20 96-90 62-129 2-130z"
        fill="#47140e"
      />
      <path d="M-22 60h44v96h-44z" fill="#eab088" />
      <path d="M-22 78h44v30c-10 16-32 18-44 4z" fill="#b9714c" opacity="0.6" />

      {/* rosto */}
      <path
        d="M-68-20C-70-80-40-106 0-106S70-80 68-20c-1 36-7 62-24 85C31 83 16 95 0 95s-31-12-44-30C-61 42-67 16-68-20z"
        fill="url(#pessoa-pele)"
      />
      <path
        d="M-68-20C-62-56-34-76 8-90 40-76 62-54 68-20 70-80 40-106 0-106S-70-80-68-20z"
        fill="#c98660"
        opacity="0.4"
      />
      <circle cx="-42" cy="30" r="21" fill="url(#pessoa-rubor)" />
      <circle cx="42" cy="30" r="21" fill="url(#pessoa-rubor)" />

      {/* mecha que vai para trás do ombro */}
      <path
        d="M8-129C-58-134-98-90-98-18c0 66-6 124-22 184 16 8 40 8 60 0C-52 120-52 90-58 52-64 20-72-8-64-36-52-66-24-84 9-96z"
        fill="url(#pessoa-cabelo)"
      />

      <g transform="translate(0 -16)">
        {/* ombros e blusa */}
        <path
          d="M-147 352c-4-108 9-168 61-186 28-8 48-10 61-22 10 14 40 14 50 0 13 12 33 14 61 22 52 18 65 78 61 186z"
          fill="#f0b993"
        />
        <path
          d="M-44 164c12 2 24 6 32 12M44 164c-12 2-24 6-32 12"
          fill="none"
          stroke="#d3936c"
          strokeWidth="2.6"
          opacity="0.7"
        />
        <path
          d="M-100 330c-4-60-4-104 2-142 60 16 136 16 196 0 6 38 6 82 2 142z"
          fill="url(#pessoa-xadrez)"
        />
        <path
          d="M-98 192c-2-14 4-26 12-30l22-6c-4 14-4 28-2 42zM98 192c2-14-4-26-12-30l-22-6c4 14 4 28 2 42z"
          fill="url(#pessoa-xadrez)"
        />
        <path
          d="M-98 190c9 9 15-1 22 5s14 0 21 4 14-1 21 3 14-1 21 1 14-3 21-1 14-6 21-3 14-6 21-4 14-9 22-5 12-7 26 0"
          fill="none"
          stroke="#d95676"
          strokeWidth="3.5"
        />
      </g>

      {/* mecha da frente */}
      <path
        d="M4-129C64-131 98-90 98-18c0 70 4 122 20 196 4 16 2 30-6 44-14 6-36 4-50-6 6-52-6-108 0-164 6-30 11-60 1-90C54-68 32-86 7-96z"
        fill="url(#pessoa-cabelo)"
      />
      <g fill="none" stroke="#b9543b" strokeWidth="3.5" opacity="0.75">
        <path d="M-24-110C-66-92-82-58-81-14c1 50-3 96-15 144" />
        <path d="M36-108C72-88 83-54 82-12c-1 60 4 110 15 164" />
      </g>
      <g fill="none" stroke="#47140e" strokeWidth="2.5" opacity="0.55">
        <path d="M-10-112C-58-96-74-62-73-24c0 44 4 90-8 150M-90 20c0 40-4 80-14 120" />
        <path d="M22-106C62-86 74-52 73-18c0 60-4 120 8 190M91 30c2 50 8 90 17 130" />
      </g>

      {/* sobrancelhas */}
      <path
        d="M-15-34c-11-6-25-8-38 2 11-9 26-12 38-5 3 2 3 4 0 3zM15-34c11-6 25-8 38 2-11-9-26-12-38-5-3 2-3 4 0 3z"
        fill="#5a2117"
        stroke="#5a2117"
        strokeWidth="2.4"
      />

      {/* olhos */}
      <g clipPath="url(#pessoa-olhos)">
        <path d="M-50-22h100v32H-50z" fill="#fffaf6" />
        <circle cx="-30" cy="-6" r="9.5" fill="#5b2e1b" />
        <circle cx="30" cy="-6" r="9.5" fill="#5b2e1b" />
        <circle cx="-30" cy="-6" r="5" fill="#1d0d08" />
        <circle cx="30" cy="-6" r="5" fill="#1d0d08" />
        <circle cx="-26.5" cy="-9.5" r="2.8" fill="#fff" />
        <circle cx="33.5" cy="-9.5" r="2.8" fill="#fff" />
      </g>
      <g fill="none" stroke="#24100b">
        <path d="M-49-6C-42-18-24-21-14-3M49-6C42-18 24-21 14-3" strokeWidth="4" />
        <path
          d="M-47-8c-3-1-6-3-8-6M-43-13c-3-2-5-4-6-7M47-8c3-1 6-3 8-6M43-13c3-2 5-4 6-7"
          strokeWidth="1.9"
        />
        <path d="M-44 0C-37 6-24 6-17 0M44 0C37 6 24 6 17 0" strokeWidth="1.4" opacity="0.5" />
      </g>

      {/* nariz */}
      <path d="M-9 25c2 5 6 3 9 6 3-3 7-1 9-6" fill="none" stroke="#c67e59" strokeWidth="2.6" />
      <path d="M1-8v24" stroke="#fff" strokeWidth="4" opacity="0.3" />

      {/* boca */}
      <path
        d="M-31 45c9-2 18-4 26-4 2 0 3 1 5 1s3-1 5-1c8 0 17 2 26 4-7 17-18 26-31 26s-24-9-31-26z"
        fill="#cf4f63"
      />
      <path d="M-25 47c16 2 34 2 50 0-6 11-14 16-25 16s-19-5-25-16z" fill="#fff" />
      <path d="M-9 68c6 2 12 2 18 0" stroke="#f2a0a8" strokeWidth="2.5" fill="none" />

      {/* óculos quase sem aro */}
      <g fill="#fff" fillOpacity="0.14" stroke="#c39a52" strokeWidth="1.8">
        <rect x="-57" y="-27" width="49" height="44" rx="14" />
        <rect x="8" y="-27" width="49" height="44" rx="14" />
      </g>
      <path
        d="M-8-9c5-5 11-5 16 0M-57-13l-9-3M57-13l9-3"
        fill="none"
        stroke="#c39a52"
        strokeWidth="3"
      />
      <path d="M-50 8l12-14M15 8l12-14" stroke="#fff" strokeWidth="3" opacity="0.35" />

      {/* laço da alça */}
      <g transform="translate(0 -14)" fill="#f3a0b2" stroke="#d95676" strokeWidth="2.4">
        <path d="M-84 164l-14 32 10-2 8 8 2-36zM-78 164l14 28-9-1-6 8-6-34z" />
        <path d="M-82 162c-12-20-36-22-38-10s18 20 38 10zM-80 162c8-22 32-26 36-14s-16 20-36 14z" />
        <circle cx="-81" cy="162" r="6" />
      </g>
    </g>
  );
}
