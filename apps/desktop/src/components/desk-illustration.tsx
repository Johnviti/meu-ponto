/** Ilustração própria: pessoa em home office com o cartão de ponto na tela. Só decorativa. */
export function DeskIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 340 220" className={className} aria-hidden>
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
      {/* pessoa */}
      <path d="M134 196c0-44 20-66 60-66s60 22 60 66z" fill="#3366ff" />
      <path d="M178 118h32v18c0 9-7 15-16 15s-16-6-16-15z" fill="#c98a63" />
      <path
        d="M176 132c4 13 11 19 18 19s14-6 18-19l9 4c-3 17-14 28-27 28s-24-11-27-28z"
        fill="#2450db"
      />
      <ellipse cx="194" cy="92" rx="27" ry="32" fill="#dd9f77" />
      <path
        d="M164 96c-7-34 8-54 33-53 24 1 35 21 28 51-3-13-8-20-13-25-12 8-29 10-41 9-4 5-6 11-7 18z"
        fill="#231a2e"
      />
      <circle cx="166" cy="97" r="6" fill="#dd9f77" />
      <circle cx="222" cy="97" r="6" fill="#dd9f77" />
      <path d="M183 94v2M205 94v2" stroke="#231a2e" strokeWidth="4" strokeLinecap="round" />
      <path
        d="M187 108c4 4 10 4 14 0"
        fill="none"
        stroke="#231a2e"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      {/* notebook */}
      <rect x="146" y="142" width="96" height="60" rx="7" fill="#12172d" />
      <rect x="152" y="148" width="84" height="48" rx="3" fill="#2a3152" />
      <circle cx="194" cy="172" r="12" fill="#2bb58a" />
      <path
        d="M188 172l4.5 4.5 8-9"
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
