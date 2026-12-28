/** Ilustração própria: pessoa em home office com o cartão de ponto na tela. Só decorativa. */
export function DeskIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 340 220" className={className} aria-hidden>
      <defs>
        <pattern id="xadrez" width="7" height="7" patternUnits="userSpaceOnUse">
          <path d="M0 0h3.5v7H0zM0 0h7v3.5H0z" fill="#e0637f" opacity="0.5" />
          <path d="M0 0h3.5v3.5H0z" fill="#e0637f" opacity="0.6" />
        </pattern>
      </defs>
      <circle cx="196" cy="112" r="96" fill="#dcd8fa" />
      {/* relógio de parede */}
      <circle cx="74" cy="52" r="25" fill="#fff" />
      <circle cx="74" cy="52" r="25" fill="none" stroke="#12172d" strokeWidth="4" />
      <path
        d="M74 37v15l10 7"
        fill="none"
        stroke="#3366ff"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* quadros */}
      <rect x="276" y="40" width="38" height="48" rx="5" fill="#fff" />
      <path d="M283 78l9-13 7 8 5-6 6 11z" fill="#b9c6ff" />
      <circle cx="303" cy="54" r="4" fill="#f0b429" />
      {/* pessoa: cabelo de trás, corpo, blusa, rosto, cabelo da frente, óculos */}
      <path
        d="M197 36c-28-1-43 18-43 46 0 27-2 44-10 62 14 8 32 10 50 10 20 0 40-1 52-9-8-18-9-36-9-61 0-28-13-47-40-48z"
        fill="#571a14"
      />
      <path d="M137 204c-1-41 10-61 44-67h26c34 6 45 26 44 67z" fill="#eeb48f" />
      <path d="M182 104h24v28c0 7-5 12-12 12s-12-5-12-12z" fill="#d99a73" />
      <path d="M153 204c-2-22-1-40 2-57 26 7 52 7 78 0 3 17 4 35 2 57z" fill="#f9bccb" />
      <path d="M153 204c-2-22-1-40 2-57 26 7 52 7 78 0 3 17 4 35 2 57z" fill="url(#xadrez)" />
      <path d="M155 149l5-13 10-2-3 18zM233 149l-6-14-10-2 4 19z" fill="#f9bccb" />
      <path d="M155 149l5-13 10-2-3 18zM233 149l-6-14-10-2 4 19z" fill="url(#xadrez)" />
      <path
        d="M156 149c25 7 51 7 76 0"
        fill="none"
        stroke="#d9607d"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M169 77c0-20 11-31 25-31s25 11 25 31c0 22-11 37-25 37s-25-15-25-37z"
        fill="#f4c4a1"
      />
      <circle cx="176" cy="95" r="5" fill="#ee8f84" opacity="0.4" />
      <circle cx="212" cy="95" r="5" fill="#ee8f84" opacity="0.4" />
      <path
        d="M175 71c4-3 8-3 13-1M200 70c5-2 9-2 13 1"
        fill="none"
        stroke="#571a14"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect x="172" y="75" width="19" height="15" rx="5" fill="#fff" opacity="0.35" />
      <rect x="197" y="75" width="19" height="15" rx="5" fill="#fff" opacity="0.35" />
      <ellipse cx="182" cy="83" rx="2.9" ry="3.7" fill="#2b1713" />
      <ellipse cx="206" cy="83" rx="2.9" ry="3.7" fill="#2b1713" />
      <circle cx="183" cy="81.5" r="1" fill="#fff" />
      <circle cx="207" cy="81.5" r="1" fill="#fff" />
      <path
        d="M177 81c2-3 7-4 10-1M201 80c3-3 8-2 10 1"
        fill="none"
        stroke="#2b1713"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M193 87c-1 3-1 5 2 5"
        fill="none"
        stroke="#d08d68"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M184 98c7 2 13 2 20 0-1 6-5 9-10 9s-9-3-10-9z"
        fill="#fff"
        stroke="#cc4f63"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M204 37c-32-4-50 16-50 46 0 26-3 42-10 58-2 5-5 9-8 12 11 5 24 3 32-3-2-15 0-26 2-40 1-9-1-16-1-26 1-19 14-29 35-40z"
        fill="#7a2a1e"
      />
      <path
        d="M203 37c21 1 34 18 34 45 0 26 2 43 11 61-8 4-16 5-22 3-6-16-7-32-6-49 1-20-3-41-19-54z"
        fill="#7a2a1e"
      />
      <path
        d="M180 52c-13 10-17 24-17 42 0 18-3 33-10 47M223 61c6 11 7 21 7 35 0 15 2 26 7 38"
        fill="none"
        stroke="#a2412d"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <g fill="none" stroke="#c8963e" strokeWidth="1.5" strokeLinecap="round">
        <rect x="172" y="75" width="19" height="15" rx="5" />
        <rect x="197" y="75" width="19" height="15" rx="5" />
        <path d="M191 80c2-2 4-2 6 0M172 79l-3-1M216 79l3-1" />
      </g>
      {/* laço da alça */}
      <path
        d="M228 143c-3-7-12-9-14-5s4 8 14 5zM228 143c3-7 12-9 14-5s-4 8-14 5zM227 143l-5 10 5-1 2-8 4 7 4-2-7-7z"
        fill="#f0899f"
        stroke="#c94e6c"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* notebook */}
      <rect x="148" y="160" width="92" height="43" rx="6" fill="#12172d" />
      <rect x="154" y="166" width="80" height="33" rx="3" fill="#2a3152" />
      <circle cx="194" cy="182" r="11" fill="#2bb58a" />
      <path
        d="M188.5 182l4 4 7.5-8.5"
        fill="none"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M134 201h120l6 7H128z" fill="#454d73" />
      {/* planta */}
      <path d="M292 176c-22-10-25-30-19-46 15 8 21 24 19 46z" fill="#0f9d8a" />
      <path d="M292 176c0-26 10-41 27-46 4 19-5 38-27 46z" fill="#2bb58a" />
      <path d="M292 178c-5-28-3-48 2-62 9 17 9 40-2 62z" fill="#0a6b4d" />
      <path d="M275 174h35l-5 34h-25z" fill="#fff" />
      {/* caneca e cartão */}
      <path d="M80 182h26v18a8 8 0 0 1-8 8H88a8 8 0 0 1-8-8z" fill="#f0b429" />
      <path d="M106 187h4a7 7 0 0 1 0 14h-4" fill="none" stroke="#f0b429" strokeWidth="4" />
      <path
        d="M90 175c-3-5 3-7 0-12M98 175c-3-5 3-7 0-12"
        fill="none"
        stroke="#a79ff0"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M22 200h46v8H22z" fill="#8b5cf6" />
      <path d="M27 192h38v8H27z" fill="#b9c6ff" />
      <rect x="6" y="208" width="328" height="6" rx="3" fill="#a79ff0" />
    </svg>
  );
}
