/* Agent Island floating-island UI. Embedded in the helper binary; no network. */
(function () {
  'use strict';

  var SVG_TEMPLATE =
    '<svg class="ring" viewBox="0 0 44 44" aria-hidden="true">' +
    '<circle class="ring-track" cx="22" cy="22" r="19"></circle>' +
    '<circle class="ring-arc" cx="22" cy="22" r="19"></circle>' +
    '</svg>';

  /* Dedicated Bot fallback glyph (static inline SVG; no XML namespaces, URLs or handlers). */
  var BOT_FALLBACK_SVG =
    '<svg class="bot-fallback-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="4" y="7.5" width="16" height="12" rx="3"></rect>' +
    '<path d="M12 3v4.5"></path>' +
    '<circle cx="9" cy="13" r="1.1"></circle>' +
    '<circle cx="15" cy="13" r="1.1"></circle>' +
    '<path d="M9.5 16.6h5"></path>' +
    '</svg>';

  /* Original brand SVG glyphs (paths/colors identical to src/agent-brand-data.json;
     no XML namespace attributes, no URLs, no external resources). */
  var BRAND_ICONS = {
    aider: {
      viewBox: '0 0 436 436',
      markup: "<g transform=\"translate(0,436) scale(0.1,-0.1)\" fill=\"currentColor\" stroke=\"none\"><path d=\"M0 2180 l0 -2180 2180 0 2180 0 0 2180 0 2180 -2180 0 -2180 0 0 -2180z m2705 1818 c20 -20 28 -121 30 -398 l2 -305 216 -5 c118 -3 218 -8 222 -12 3 -3 10 -46 15 -95 5 -48 16 -126 25 -172 17 -86 17 -81 -17 -233 -14 -67 -13 -365 2 -438 21 -100 22 -159 5 -247 -24 -122 -24 -363 1 -458 23 -88 23 -213 1 -330 -9 -49 -17 -109 -17 -132 l0 -43 203 0 c111 0 208 -4 216 -9 10 -6 18 -51 27 -148 8 -76 16 -152 20 -168 7 -39 -23 -361 -37 -387 -10 -18 -21 -19 -214 -16 -135 2 -208 7 -215 14 -22 22 -33 301 -21 501 6 102 8 189 5 194 -8 13 -417 12 -431 -2 -12 -12 -8 -146 8 -261 8 -55 8 -95 1 -140 -6 -35 -14 -99 -17 -143 -9 -123 -14 -141 -41 -154 -18 -8 -217 -11 -679 -11 l-653 0 -11 33 c-31 97 -43 336 -27 533 5 56 6 113 2 128 l-6 26 -194 0 c-211 0 -252 4 -261 28 -12 33 -17 392 -6 522 15 186 -2 174 260 180 115 3 213 8 217 12 4 4 1 52 -5 105 -7 54 -17 130 -22 168 -7 56 -5 91 11 171 10 55 22 130 26 166 4 36 10 72 15 79 7 12 128 15 665 19 l658 5 8 30 c5 18 4 72 -3 130 -12 115 -7 346 11 454 10 61 10 75 -1 82 -8 5 -300 9 -650 9 l-636 0 -27 25 c-18 16 -26 34 -26 57 0 18 -5 87 -10 153 -10 128 5 449 22 472 5 7 26 13 46 15 78 6 1281 3 1287 -4z\"/><path d=\"M1360 1833 c0 -5 -1 -164 -3 -356 l-2 -347 625 -1 c704 -1 708 -1 722 7 5 4 7 20 4 38 -29 141 -32 491 -6 595 9 38 8 45 -7 57 -15 11 -139 13 -675 14 -362 0 -658 -3 -658 -7z\"/></g>"
    },
    claude: {
      viewBox: '0 0 24 24',
      markup: "<path fill=\"#D97757\" fill-rule=\"nonzero\" d=\"M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z\"/>"
    },
    codex: {
      viewBox: '0 0 24 24',
      markup: "<path fill=\"currentColor\" fill-rule=\"evenodd\" d=\"M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z\"/>"
    },
    copilot: {
      viewBox: '0 0 16 16',
      markup: "<path fill=\"currentColor\" d=\"M7.998 15.035c-4.562 0-7.873-2.914-7.998-3.749V9.338c.085-.628.677-1.686 1.588-2.065.013-.07.024-.143.036-.218.029-.183.06-.384.126-.612-.201-.508-.254-1.084-.254-1.656 0-.87.128-1.769.693-2.484.579-.733 1.494-1.124 2.724-1.261 1.206-.134 2.262.034 2.944.765.05.053.096.108.139.165.044-.057.094-.112.143-.165.682-.731 1.738-.899 2.944-.765 1.23.137 2.145.528 2.724 1.261.566.715.693 1.614.693 2.484 0 .572-.053 1.148-.254 1.656.066.228.098.429.126.612.012.076.024.148.037.218.924.385 1.522 1.471 1.591 2.095v1.872c0 .766-3.351 3.795-8.002 3.795Zm0-1.485c2.28 0 4.584-1.11 5.002-1.433V7.862l-.023-.116c-.49.21-1.075.291-1.727.291-1.146 0-2.059-.327-2.71-.991A3.222 3.222 0 0 1 8 6.303a3.24 3.24 0 0 1-.544.743c-.65.664-1.563.991-2.71.991-.652 0-1.236-.081-1.727-.291l-.023.116v4.255c.419.323 2.722 1.433 5.002 1.433ZM6.762 2.83c-.193-.206-.637-.413-1.682-.297-1.019.113-1.479.404-1.713.7-.247.312-.369.789-.369 1.554 0 .793.129 1.171.308 1.371.162.181.519.379 1.442.379.853 0 1.339-.235 1.638-.54.315-.322.527-.827.617-1.553.117-.935-.037-1.395-.241-1.614Zm4.155-.297c-1.044-.116-1.488.091-1.681.297-.204.219-.359.679-.242 1.614.091.726.303 1.231.618 1.553.299.305.784.54 1.638.54.922 0 1.28-.198 1.442-.379.179-.2.308-.578.308-1.371 0-.765-.123-1.242-.37-1.554-.233-.296-.693-.587-1.713-.7Z\"/><path fill=\"currentColor\" d=\"M6.25 9.037a.75.75 0 0 1 .75.75v1.501a.75.75 0 0 1-1.5 0V9.787a.75.75 0 0 1 .75-.75Zm4.25.75v1.501a.75.75 0 0 1-1.5 0V9.787a.75.75 0 0 1 1.5 0Z\"/>"
    },
    droid: {
      viewBox: '0 0 20 20',
      markup: "<rect width=\"20\" height=\"20\" rx=\"4\" fill=\"#000\"/><g transform=\"translate(0.4 0.75)\"><path fill=\"#fff\" d=\"M13.9062 3.20484C13.8706 3.19623 13.8373 3.18019 13.8086 3.15788C13.7799 3.13552 13.7565 3.10743 13.74 3.07546C13.7234 3.04349 13.7142 3.00841 13.7128 2.97263C13.7115 2.93682 13.7181 2.90121 13.7322 2.86815C14.2188 1.71337 14.4334 0.789376 14.087 0.402562C13.1693 -0.623688 9.48933 1.41705 8.31598 2.10822C8.28457 2.12665 8.24942 2.13825 8.21299 2.14222C8.17656 2.14618 8.13967 2.14242 8.10486 2.13122C8.07004 2.12003 8.03809 2.10163 8.01123 2.0773C7.98437 2.05297 7.96323 2.02326 7.94918 1.99024C7.45597 0.83788 6.93748 0.036362 6.41194 0.00160127C5.01894 -0.0913635 3.89616 3.88951 3.56749 5.18697C3.5587 5.22173 3.54233 5.25423 3.5195 5.2822C3.49662 5.31021 3.46781 5.33305 3.43507 5.34918C3.40233 5.3653 3.36639 5.37432 3.32971 5.37561C3.29307 5.37694 3.25656 5.37052 3.22266 5.35677C2.03854 4.88225 1.09066 4.67288 0.694439 5.01078C-0.35788 5.90567 1.73432 9.49452 2.44305 10.6388C2.462 10.6694 2.47393 10.7037 2.47804 10.7392C2.48214 10.7748 2.47833 10.8108 2.46684 10.8447C2.45536 10.8787 2.43646 10.9099 2.41147 10.9361C2.38648 10.9623 2.35598 10.9828 2.32203 10.9965C1.14081 11.4775 0.318936 11.9831 0.282878 12.4956C0.187966 13.8541 4.26959 14.9491 5.60043 15.2696C5.63599 15.2783 5.66919 15.2943 5.69783 15.3167C5.72642 15.339 5.7498 15.3671 5.76625 15.399C5.78275 15.4309 5.79199 15.4659 5.79332 15.5016C5.79469 15.5373 5.78814 15.5729 5.77409 15.6059C5.28751 16.7607 5.07282 17.6851 5.41931 18.0715C6.33693 19.0977 10.0173 17.0574 11.1907 16.3662C11.2221 16.3477 11.2573 16.3361 11.2937 16.3321C11.3302 16.3281 11.3671 16.3318 11.4019 16.343C11.4368 16.3542 11.4687 16.3727 11.4955 16.397C11.5224 16.4214 11.5435 16.4511 11.5575 16.4842C12.0507 17.6362 12.5688 18.4377 13.0947 18.4729C14.4877 18.5654 15.6105 14.5849 15.9388 13.2871C15.9476 13.2524 15.9641 13.2199 15.987 13.192C16.0099 13.164 16.0388 13.1412 16.0716 13.1251C16.1043 13.1091 16.1403 13.1001 16.177 13.0988C16.2136 13.0975 16.2502 13.1039 16.284 13.1177C17.4681 13.5922 18.4156 13.8012 18.8122 13.4637C19.8646 12.5688 17.7719 8.97953 17.0632 7.83525C17.0444 7.80462 17.0326 7.77034 17.0286 7.73485C17.0245 7.69932 17.0284 7.66335 17.0399 7.62944C17.0514 7.59549 17.0702 7.56436 17.0951 7.53817C17.12 7.51198 17.1504 7.49129 17.1842 7.47758C18.3659 6.99659 19.1877 6.4909 19.2234 5.97838C19.3187 4.61989 15.2367 3.52497 13.9062 3.20484ZM12.3081 1.90249C12.5758 2.37055 11.1961 5.48935 10.1699 7.67079C10.1527 7.70725 10.1245 7.73772 10.0891 7.75809C10.0536 7.77847 10.0126 7.78776 9.97155 7.78473C9.93052 7.7817 9.8914 7.76646 9.85952 7.74112C9.82761 7.71573 9.80444 7.68146 9.79313 7.64286C9.37866 6.22454 8.90493 4.55809 8.39805 3.14341C8.37815 3.08787 8.37915 3.02724 8.40087 2.97239C8.42258 2.9175 8.46361 2.87195 8.51658 2.84386C9.78235 2.16966 11.9483 1.27437 12.3081 1.90249ZM6.24201 2.28849C6.77045 2.43481 8.05612 5.59161 8.91198 7.84176C8.92628 7.87935 8.92839 7.9203 8.91811 7.95914C8.90779 7.99794 8.88558 8.03274 8.85441 8.0589C8.8232 8.08505 8.78457 8.10126 8.74367 8.10534C8.70276 8.10946 8.66156 8.10126 8.62559 8.08185C7.30304 7.36603 5.76082 6.51318 4.37652 5.86242C4.32231 5.83676 4.27921 5.79322 4.25483 5.73947C4.23046 5.68575 4.22644 5.62532 4.24348 5.56898C4.65089 4.22058 5.53204 2.09246 6.24201 2.28849ZM2.23251 6.74474C2.71204 6.48363 5.91044 7.82923 8.14688 8.83002C8.18431 8.84675 8.21556 8.87424 8.23645 8.90884C8.25734 8.94339 8.26687 8.98341 8.26376 9.02343C8.26061 9.06344 8.24503 9.10156 8.219 9.13268C8.19301 9.16376 8.15787 9.1864 8.11828 9.19743C6.66435 9.60162 4.95511 10.0636 3.50449 10.558C3.44763 10.5772 3.38554 10.5762 3.32938 10.555C3.27322 10.5339 3.22655 10.4939 3.19779 10.4423C2.50771 9.2079 1.58802 7.09558 2.23251 6.74474ZM2.62832 12.6606C2.77794 12.1452 6.0153 10.8914 8.32261 10.0567C8.36116 10.0428 8.40319 10.0407 8.44297 10.0508C8.4828 10.0608 8.51849 10.0825 8.5453 10.1129C8.57208 10.1433 8.58874 10.181 8.59293 10.2209C8.59711 10.2607 8.5887 10.3009 8.56881 10.336C7.83438 11.6258 6.95986 13.1298 6.29258 14.4794C6.26651 14.5325 6.22187 14.5747 6.16671 14.5986C6.11158 14.6224 6.04954 14.6263 5.99168 14.6096C4.60903 14.2147 2.42689 13.353 2.62832 12.6606ZM7.19776 16.5707C6.92961 16.1031 8.30977 12.9839 9.33597 10.8029C9.35313 10.7664 9.38136 10.7359 9.41679 10.7155C9.45227 10.6952 9.49326 10.6859 9.53429 10.6889C9.57537 10.6919 9.61445 10.7072 9.64632 10.7325C9.67824 10.7579 9.7014 10.7922 9.71272 10.8308C10.1272 12.2487 10.6009 13.9156 11.1078 15.3303C11.1276 15.3858 11.1265 15.4463 11.1047 15.5011C11.0829 15.5559 11.0418 15.6014 10.9888 15.6294C9.7235 16.3023 7.5571 17.1993 7.19901 16.5707H7.19776ZM13.2638 16.1847C12.735 16.0388 11.4493 12.8817 10.5935 10.6315C10.5791 10.5938 10.5769 10.5528 10.5872 10.5139C10.5975 10.475 10.6198 10.4401 10.6511 10.414C10.6823 10.3878 10.7211 10.3716 10.762 10.3676C10.803 10.3635 10.8443 10.3719 10.8803 10.3914C12.2024 11.1072 13.745 11.9605 15.1289 12.6113C15.1832 12.6368 15.2264 12.6803 15.2508 12.7341C15.2752 12.7878 15.2792 12.8483 15.262 12.9047C14.855 14.2551 13.9738 16.3811 13.2638 16.1847ZM17.2733 11.7285C16.7934 11.99 13.5954 10.644 11.3586 9.64322C11.3211 9.62648 11.2899 9.599 11.269 9.5644C11.2481 9.52984 11.2386 9.48983 11.2417 9.44981C11.2448 9.40979 11.2604 9.37168 11.2864 9.34056C11.3124 9.30947 11.3476 9.28688 11.3871 9.27584C12.8415 8.87165 14.5503 8.40962 16.0009 7.91529C16.0579 7.89601 16.1201 7.89706 16.1763 7.91832C16.2326 7.93958 16.2793 7.97963 16.3081 8.03133C16.9977 9.26534 17.9174 11.378 17.2733 11.7285ZM16.8775 5.81266C16.7275 6.32842 13.4905 7.58227 11.1832 8.41693C11.1446 8.43092 11.1025 8.43302 11.0627 8.42299C11.0228 8.41293 10.987 8.39122 10.9602 8.36075C10.9334 8.33027 10.9168 8.29248 10.9126 8.2525C10.9085 8.21257 10.917 8.17231 10.937 8.13719C11.6711 6.84781 12.5456 5.3434 13.2129 3.99379C13.2391 3.94088 13.2837 3.8988 13.3389 3.87504C13.394 3.85127 13.456 3.84735 13.5138 3.86404C14.8964 4.26096 17.0785 5.12028 16.8775 5.81266Z\"/></g>"
    },
    grok: {
      viewBox: '0 0 35 33',
      markup: "<path fill=\"currentColor\" d=\"M13.2371 21.0407L24.3186 12.8506C24.8619 12.4491 25.6384 12.6057 25.8973 13.2294C27.2597 16.5185 26.651 20.4712 23.9403 23.1851C21.2297 25.8989 17.4581 26.4941 14.0108 25.1386L10.2449 26.8843C15.6463 30.5806 22.2053 29.6665 26.304 25.5601C29.5551 22.3051 30.562 17.8683 29.6205 13.8673L29.629 13.8758C28.2637 7.99809 29.9647 5.64871 33.449 0.844576C33.5314 0.730667 33.6139 0.616757 33.6964 0.5L29.1113 5.09055V5.07631L13.2343 21.0436\"/><path fill=\"currentColor\" d=\"M10.9503 23.0313C7.07343 19.3235 7.74185 13.5853 11.0498 10.2763C13.4959 7.82722 17.5036 6.82767 21.0021 8.2971L24.7595 6.55998C24.0826 6.07017 23.215 5.54334 22.2195 5.17313C17.7198 3.31926 12.3326 4.24192 8.67479 7.90126C5.15635 11.4239 4.0499 16.8403 5.94992 21.4622C7.36924 24.9165 5.04257 27.3598 2.69884 29.826C1.86829 30.7002 1.0349 31.5745 0.36364 32.5L10.9474 23.0341\"/>"
    },
    kilo: {
      viewBox: '0 0 512 512',
      markup: "<path d=\"M512 0H0V512H512V0Z\" fill=\"black\"/><path d=\"M322 377H377V421H307.857L278 391.143V322H322V377ZM421 307.857L391.143 278H322V322L377 322V377H421V307.857ZM234 278H190V322H234V278ZM91 391.143L120.857 421H234V377H135V278H91V391.143ZM371.172 189.999V120.856L341.315 90.9995H278V135H327.172V189.999H278V233.999H421V189.999H371.172ZM135 91H91V233.999H135V184.5H190V233.999H234V184.5L190 140.5H135V91ZM234 91H190V140.5H234V91Z\" fill=\"#FAF74F\"/>"
    },
    omp: {
      viewBox: '0 0 64 64',
      markup: "<path fill=\"#9362f4\" d=\"M10 14h44v9H43v33h-9V23h-9v22h-9V23H10z\"/>"
    },
    opencode: {
      viewBox: '0 0 512 512',
      markup: "<path d=\"M320 224V352H192V224H320Z\" fill=\"currentColor\" fill-opacity=\"0.28\"/><path fill=\"currentColor\" fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M384 416H128V96H384V416ZM320 160H192V352H320V160Z\"/>"
    },
    pi: {
      viewBox: '0 0 800 800',
      markup: "<path fill=\"currentColor\" fill-rule=\"evenodd\" d=\"M165.29 165.29 H517.36 V400 H400 V517.36 H282.65 V634.72 H165.29 Z M282.65 282.65 V400 H400 V282.65 Z\"/><path fill=\"currentColor\" d=\"M517.36 400 H634.72 V634.72 H517.36 Z\"/>"
    }
  };

  /* Normalized agent alias -> canonical brand key (null-prototype, frozen;
     identical to AGENT_BRAND_ALIASES in src/agent-brand-data.json). */
  var BRAND_ALIASES = Object.freeze(Object.assign(Object.create(null), {
    claude: "claude",
    claudeagentteams: "claude",
    claudecode: "claude",
    openclaude: "claude",
    anthropicclaude: "claude",
    codex: "codex",
    openai: "codex",
    openaicodex: "codex",
    chatgpt: "codex",
    copilot: "copilot",
    githubcopilot: "copilot",
    ghcopilot: "copilot",
    opencode: "opencode",
    opencode2: "opencode",
    opencodeai: "opencode",
    grok: "grok",
    grokcli: "grok",
    droid: "droid",
    factory: "droid",
    factorydroid: "droid",
    factoryai: "droid",
    aider: "aider",
    aiderchat: "aider",
    aiderai: "aider",
    pi: "pi",
    pidev: "pi",
    omp: "omp",
    ompsh: "omp",
    ohmypi: "omp",
    kilo: "kilo",
    kilocode: "kilo",
    kilocli: "kilo",
    antigravity: "antigravity",
    agy: "antigravity",
    hermes: "hermes",
    hermesagent: "hermes",
    dsh: "dsh",
    dsb: "dsh",
    deepseek: "dsh",
    deepseekharness: "dsh",
    dshtui: "dsh",
    dst: "dsh",
    cursor: "cursor",
    cursoragent: "cursor",
    cursorcli: "cursor",
    cursorai: "cursor",
    gemini: "gemini",
    geminicli: "gemini",
    geminiagent: "gemini",
    kimi: "kimi",
    kimicli: "kimi",
    qwencode: "qwen-code",
    qwen: "qwen-code",
    qwencli: "qwen-code",
    qwencoder: "qwen-code",
    trae: "trae",
    traecli: "trae",
    traeai: "trae",
    cline: "cline",
    clinecli: "cline",
    clineai: "cline",
    devin: "devin",
    devinai: "devin",
    devincli: "devin",
    kiro: "kiro",
    kirocli: "kiro",
    kiroai: "kiro",
    goose: "goose",
    goosecli: "goose",
    amp: "amp",
    ampcoder: "amp",
    ampcli: "amp",
    crush: "crush",
    crushcli: "crush",
    charmcrush: "crush",
    aug: "aug",
    auggie: "aug",
    augment: "aug",
    augmentcode: "aug",
    codebuddy: "codebuddy",
    codebuddycli: "codebuddy",
    qoder: "qoder",
    qodercli: "qoder",
    qodercn: "qoder-cn",
    qoderchina: "qoder-cn",
    openclaw: "openclaw",
    openclawcli: "openclaw",
    mimocode: "mimo-code",
    mimo: "mimo-code",
    xiaomimimo: "mimo-code",
    minimaxcode: "minimax-code",
    minimax: "minimax-code",
    minimaxai: "minimax-code",
    mcode: "minimax-code",
    continue: "continue",
    continuecli: "continue",
    continuedev: "continue",
    mistralvibe: "mistral-vibe",
    mistral: "mistral-vibe",
    rovo: "rovo",
    rovodev: "rovo",
    atlassianrovo: "rovo",
    muse: "muse",
    musecli: "muse",
    metamuse: "muse",
    zcode: "zcode",
    zcodecli: "zcode",
    jcode: "jcode",
    jcodecli: "jcode",
    ante: "ante",
    antecli: "ante",
    autohand: "autohand",
    autohandai: "autohand",
    autohandcli: "autohand",
    codebuff: "codebuff",
    codebuffai: "codebuff",
    freebuff: "freebuff",
    freebuffai: "freebuff",
    commandcode: "command-code",
    cmdcode: "command-code",
    primeagent: "prime-agent",
    primeintellect: "prime-agent",
    reasonix: "reasonix"
  }));

  /* Brand PNG keys adapted to the full-bleed circular avatar treatment (100%
     cover like real Bot avatars) instead of the default 68% contained mark on
     a neutral circle. Mirrors AGENT_BRAND_PNG_FULL_BLEED in
     src/agent-brand-data.json (opaque / rounded-square app-icon tiles). */
  var BRAND_FULL_BLEED = Object.freeze(Object.assign(Object.create(null), {
    ante: true,
    aug: true,
    autohand: true,
    cline: true,
    codebuddy: true,
    codebuff: true,
    'command-code': true,
    crush: true,
    cursor: true,
    devin: true,
    freebuff: true,
    hermes: true,
    jcode: true,
    kimi: true,
    kiro: true,
    'mimo-code': true,
    'minimax-code': true,
    'prime-agent': true,
    qoder: true,
    'qoder-cn': true,
    trae: true,
    zcode: true
  }));

  var DEFAULT_AVATAR_BG = '#b3dbf4';
  var MAX_AVATAR_KEY_CHARS = 128;
  var MAX_AVATAR_EMOJI_CHARS = 16;
  var MAX_AVATAR_DATA_URI_CHARS = 220 * 1024;
  var AVATAR_KEY_RE = /^[A-Za-z0-9:._-]+$/;
  var AVATAR_BG_RE = /^#[0-9a-fA-F]{6}$/;
  var AVATAR_URI_RE = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/;

  var DEFAULT_METRICS = {
    capsuleThickness: 48,
    capsulePad: 8,
    slot: 36,
    avatar: 28,
    idleSlot: 30,
    badge: 13,
    shadowPad: 16,
    padTop: 16,
    padRight: 16,
    padBottom: 16,
    padLeft: 16,
    cardGap: 6,
    edgeMargin: 8,
    cardWidth: 370,
    cardHeight: 482,
    cardScale: 0.85
  };

  var COLORS = [
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#f97316',
    '#10b981',
    '#06b6d4',
    '#ef4444',
    '#6366f1',
    '#d946ef',
    '#f59e0b'
  ];

  var MAX_CAPSULE_ITEMS = 8;
  var HEARTBEAT_INTERVAL_MS = 2000;
  var TOAST_DURATION_MS = 2600;
  var DRAG_START_THRESHOLD_PX = 4;

  /* Compact offline UI dictionary (English / Simplified Chinese / Korean /
     Japanese). Full panel strings live in src/i18n.ts; this only covers the
     floating-island card, toast and tooltips. Unknown values fall back to
     zh-CN. */
  var MESSAGES = {
    'zh-CN': {
      capsuleAriaLabel: 'Agent Island 悬浮岛',
      summaryItemsOne: '{count} 项',
      summaryItemsMany: '{count} 项',
      summaryActive: '进行中 {count}',
      summaryNeeds: '需要你 {count}',
      summaryUnread: '未读完成 {count}',
      summaryTotal: '共 {count} 项',
      summaryWorking: '进行中 {count}',
      summaryConfirm: '待确认 {count}',
      summaryWaiting: '等待中 {count}',
      groupWaiting: '等待中',

      summaryDone: '已完成 {count}',
      summaryFailed: '失败 {count}',
      groupNeeds: '待你确认',
      groupWorking: '进行中',
      groupFinished: '已完成 / 失败',
      inlineProject: '项目',
      inlineRecent: '最近消息',
      inlineRemote: '服务器',
      inlineTokens: 'Token',
      inlineMessages: '消息数',
      toggleGroup: '{label}（{count}）',
      remotePlaceholderHint: '远程 Bot 头像需等待 Orca 版本支持自动获取',
      clearAll: '全部已读',
      empty: '暂无进行中的任务',
      botOff: 'Bot 监控已关闭（仅提示，不影响 Agent 任务）',
      toastDone: '已完成',
      overflowBottom: '已到底部，点击展开全部详情',
      overflowMore: '还有 {count} 项，点击展开全部详情',
      dismissRow: '清除此通知',
      messagesOne: '{count} 条消息',
      messagesMany: '{count} 条消息'
    },
    en: {
      capsuleAriaLabel: 'Agent Island floating island',
      summaryItemsOne: '{count} item',
      summaryItemsMany: '{count} items',
      summaryActive: 'Active {count}',
      summaryNeeds: 'Needs you {count}',
      summaryUnread: 'Unread done {count}',
      summaryTotal: 'Total {count}',
      summaryWorking: 'In progress {count}',
      summaryConfirm: 'Needs you {count}',
      summaryWaiting: 'Waiting {count}',
      groupWaiting: 'Waiting',

      summaryDone: 'Done {count}',
      summaryFailed: 'Failed {count}',
      groupNeeds: 'Needs you',
      groupWorking: 'In progress',
      groupFinished: 'Done / failed',
      inlineProject: 'Project',
      inlineRecent: 'Latest message',
      inlineRemote: 'Server',
      inlineTokens: 'Tokens',
      inlineMessages: 'Messages',
      toggleGroup: '{label} ({count})',
      remotePlaceholderHint: 'Remote Bot avatars need a future Orca version to be fetched automatically',
      clearAll: 'Mark all read',
      empty: 'No tasks in progress',
      botOff: 'Bot monitoring is off (informational only; Agent tasks are unaffected)',
      toastDone: 'Done',
      overflowBottom: 'At the bottom; click to expand all details',
      overflowMore: '{count} more; click to expand all details',
      dismissRow: 'Dismiss this notification',
      messagesOne: '{count} message',
      messagesMany: '{count} messages'
    },
    ko: {
      capsuleAriaLabel: 'Agent Island 플로팅 아일랜드',
      summaryItemsOne: '{count}개 항목',
      summaryItemsMany: '{count}개 항목',
      summaryActive: '진행 중 {count}',
      summaryNeeds: '확인 필요 {count}',
      summaryUnread: '미확인 완료 {count}',
      summaryTotal: '총 {count}개',
      summaryWorking: '진행 중 {count}',
      summaryConfirm: '확인 필요 {count}',
      summaryWaiting: '대기 중 {count}',
      groupWaiting: '대기 중',

      summaryDone: '완료 {count}',
      summaryFailed: '실패 {count}',
      groupNeeds: '확인 필요',
      groupWorking: '진행 중',
      groupFinished: '완료 / 실패',
      inlineProject: '프로젝트',
      inlineRecent: '최근 메시지',
      inlineRemote: '서버',
      inlineTokens: '토큰',
      inlineMessages: '메시지 수',
      toggleGroup: '{label} ({count})',
      remotePlaceholderHint: '원격 Bot 아바타의 자동 가져오기는 향후 Orca 버전 지원이 필요합니다',
      clearAll: '모두 읽음',
      empty: '진행 중인 작업이 없습니다',
      botOff: 'Bot 모니터링이 꺼져 있습니다(안내만 표시되며 Agent 작업에는 영향 없음)',
      toastDone: '완료됨',
      overflowBottom: '맨 끝입니다. 클릭하여 전체 상세 보기',
      overflowMore: '{count}개 더 있음. 클릭하여 전체 상세 보기',
      dismissRow: '이 알림 지우기',
      messagesOne: '메시지 {count}개',
      messagesMany: '메시지 {count}개'
    },
    ja: {
      capsuleAriaLabel: 'Agent Island フローティングアイランド',
      summaryItemsOne: '{count} 項目',
      summaryItemsMany: '{count} 項目',
      summaryActive: '実行中 {count}',
      summaryNeeds: '要確認 {count}',
      summaryUnread: '未読の完了 {count}',
      summaryTotal: '合計 {count} 件',
      summaryWorking: '進行中 {count}',
      summaryConfirm: '要確認 {count}',
      summaryWaiting: '待機中 {count}',
      groupWaiting: '待機中',

      summaryDone: '完了 {count}',
      summaryFailed: '失敗 {count}',
      groupNeeds: '要確認',
      groupWorking: '進行中',
      groupFinished: '完了 / 失敗',
      inlineProject: 'プロジェクト',
      inlineRecent: '最新メッセージ',
      inlineRemote: 'サーバー',
      inlineTokens: 'トークン',
      inlineMessages: 'メッセージ数',
      toggleGroup: '{label}（{count}）',
      remotePlaceholderHint: 'リモート Bot のアバター自動取得は将来の Orca バージョンの対応が必要です',
      clearAll: 'すべて既読',
      empty: '進行中のタスクはありません',
      botOff: 'Bot 監視はオフです（表示のみで Agent タスクには影響しません）',
      toastDone: '完了',
      overflowBottom: '最下部です。クリックして全詳細を展開',
      overflowMore: 'あと {count} 件。クリックして全詳細を展開',
      dismissRow: 'この通知をクリア',
      messagesOne: '{count} 件のメッセージ',
      messagesMany: '{count} 件のメッセージ'
    }
  };

  var shell = document.getElementById('shell');
  var capsule = document.getElementById('capsule');
  var toggleButton = document.getElementById('island-toggle');
  var card = document.getElementById('card');
  var toastEl = document.getElementById('toast');

  var state = {
    theme: 'dark',
    dockEdge: 'right',
    cardSide: 'left',
    expanded: false,
    monitorBot: true,
    visible: false,
    language: 'zh-CN',
    receivedAtLocal: Date.now(),
    position: null,
    snapshot: null
  };

  var seenItems = null;
  var toastTimer = null;
  var lastCapsuleSignature = null;
  var elapsedTimer = null;
  var finishedExpanded = false;
  var dragging = false;
  var dragStarted = false;
  var dragPointerId = null;
  var capturedPointerId = null;
  var pointerPressSent = false;
  var dragStartX = 0;
  var dragStartY = 0;
  var dragStartEdge = null;
  var dragStartPosition = null;
  var suppressNextClick = false;
  var suppressNextClickUntil = 0;
  var SUPPRESS_CLICK_WINDOW_MS = 600;
  var capsuleScrollOffset = 0;
  var avatarCache = Object.create(null);
  var failedAvatars = Object.create(null);
  var cardParts = { head: null, list: null, empty: null, foot: null };
  var cardScrollMemory = null;
  var pendingScrollRestore = null;

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function normalizeLanguage(value) {
    return typeof value === 'string' && hasOwn(MESSAGES, value) ? value : 'zh-CN';
  }

  function t(key, vars) {
    var dict = hasOwn(MESSAGES, state.language) ? MESSAGES[state.language] : MESSAGES['zh-CN'];
    var template = hasOwn(dict, key) ? dict[key] : hasOwn(MESSAGES['zh-CN'], key) ? MESSAGES['zh-CN'][key] : key;
    if (!vars) {
      return template;
    }
    return template.replace(/\{(\w+)\}/g, function (match, name) {
      if (!hasOwn(vars, name)) {
        return match;
      }
      var value = vars[name];
      return value === undefined || value === null ? '' : String(value);
    });
  }

  /* Singular/plural helper; zh/ko/ja dictionary pairs share the same wording. */
  function tc(oneKey, manyKey, count, vars) {
    return t(Math.abs(count) === 1 ? oneKey : manyKey, vars);
  }

  function applyLanguageMeta() {
    if (document.documentElement) {
      document.documentElement.lang = state.language;
      if (typeof document.documentElement.setAttribute === 'function') {
        document.documentElement.setAttribute('lang', state.language);
      }
    }
    if (capsule) {
      capsule.setAttribute('aria-label', t('capsuleAriaLabel'));
    }
    if (toggleButton) {
      toggleButton.setAttribute('aria-label', t('capsuleAriaLabel'));
    }
  }

  function send(message) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === 'function') {
        window.ipc.postMessage(JSON.stringify(message));
      }
    } catch (err) {
      /* IPC is unavailable during teardown; ignore. */
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function jsLength(s) {
    return s.length;
  }

  function textOr(value, fallback) {
    return typeof value === 'string' && value.length > 0 ? value : fallback;
  }

  function hasCachedAvatar(item) {
    var key = isValidAvatarKey(item.avatarKey) ? item.avatarKey : null;
    if (!key || failedAvatars[key]) {
      return false;
    }
    return isValidAvatarDataUri(avatarCache[key]);
  }

  function displayName(item) {
    var name;
    var preferBotName =
      item.kind === 'bot' ||
      (typeof item.botName === 'string' && item.botName.length > 0 && hasCachedAvatar(item));
    if (preferBotName) {
      name = textOr(item.botName, '');
      if (!name) {
        name = textOr(item.agent, '');
      }
      if (!name) {
        name = textOr(item.workspaceName, '');
      }
      return name || 'Bot';
    }
    name = textOr(item.agent, '');
    if (!name) {
      name = textOr(item.botName, '');
    }
    if (!name) {
      name = textOr(item.workspaceName, '');
    }
    return name || 'Agent';
  }

  function taskTitle(item) {
    var title = textOr(item.title, '');
    if (!title) {
      title = textOr(item.subtitle, '');
    }
    if (!title) {
      title = textOr(item.workspaceName, displayName(item));
    }
    return title;
  }

  function initialOf(name) {
    var chars = Array.from(name.trim());
    if (chars.length === 0) {
      return '?';
    }
    return chars[0].toUpperCase();
  }

  function colorFor(name) {
    var hash = 0;
    for (var i = 0; i < name.length; i += 1) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    return COLORS[hash % COLORS.length];
  }

  /* Strips only a standalone `远程` / `Remote` prefix token followed by
     whitespace; mirrors src/server-avatar.ts (so `远程办公` stays distinct). */
  function stripRemotePrefix(label) {
    var trimmed = String(label === null || label === undefined ? '' : label).trim();
    var match = /^(?:远程|Remote)\s+(.+)$/.exec(trimmed);
    return match ? match[1].trim() : trimmed;
  }

  /* Stable remote server identity for a Bot row (Issue #46); mirrors
     src/server-avatar.ts and stays identical across refreshes/restarts. */
  function remoteServerKey(item) {
    if (!item || item.kind !== 'bot') {
      return '';
    }
    var rawHostLabel = typeof item.hostLabel === 'string' ? item.hostLabel.trim() : '';
    var host = stripRemotePrefix(rawHostLabel);
    if (host) {
      return host;
    }
    var target = isObject(item.target) ? item.target : null;
    if (target && target.type === 'bot_chat' && typeof target.environment === 'string') {
      var environment = target.environment.trim();
      if (environment) {
        return environment;
      }
    }
    var id = typeof item.id === 'string' ? item.id.trim() : '';
    if (id.indexOf('remote:') === 0) {
      var parts = id.split(':');
      if ((parts[1] === 'bot' || parts[1] === 'agent') && parts.length >= 4 && parts[2]) {
        return parts[2];
      }
      return id;
    }
    if (rawHostLabel) {
      return rawHostLabel;
    }
    return '';
  }

  function hashKey(value) {
    var hash = 0;
    var text = typeof value === 'string' ? value : '';
    for (var i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    }
    return hash;
  }

  function mixHash(hash) {
    var value = hash >>> 0;
    value ^= value >>> 16;
    value = Math.imul(value, 0x7feb352d) >>> 0;
    value ^= value >>> 15;
    value = Math.imul(value, 0x846ca68b) >>> 0;
    value ^= value >>> 16;
    return value >>> 0;
  }

  function hslToHex(hue, saturation, lightness) {
    var s = saturation / 100;
    var l = lightness / 100;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var hPrime = hue / 60;
    var x = c * (1 - Math.abs((hPrime % 2) - 1));
    var m = l - c / 2;
    var r = 0;
    var g = 0;
    var b = 0;
    if (hPrime < 1) {
      r = c;
      g = x;
    } else if (hPrime < 2) {
      r = x;
      g = c;
    } else if (hPrime < 3) {
      g = c;
      b = x;
    } else if (hPrime < 4) {
      g = x;
      b = c;
    } else if (hPrime < 5) {
      r = x;
      b = c;
    } else {
      r = c;
      b = x;
    }
    var channel = function (value) {
      var byte = Math.round(Math.max(0, Math.min(1, value + m)) * 255);
      var hex = byte.toString(16);
      return hex.length < 2 ? '0' + hex : hex;
    };
    return '#' + channel(r) + channel(g) + channel(b);
  }

  /* Mirrors serverAvatarColor in src/server-avatar.ts (golden values pinned
     by test/fixtures/remote-placeholder.json). */
  function colorForServer(serverKey) {
    var mixed = mixHash(hashKey(serverKey));
    var hue = mixed % 360;
    var saturation = 55 + ((mixed >>> 9) % 12);
    var lightness = 38 + ((mixed >>> 17) % 9);
    return hslToHex(hue, saturation, lightness);
  }

  /* Placeholder initial label shared with src/server-avatar.ts. */
  function placeholderLabel(item) {
    var candidates = [item.botName, item.agent, item.title, item.workspaceName];
    for (var i = 0; i < candidates.length; i += 1) {
      var value = typeof candidates[i] === 'string' ? candidates[i].trim() : '';
      if (value) {
        return value;
      }
    }
    return 'Bot';
  }

  function islandItems(snapshot) {
    var items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
    var out = [];
    for (var i = 0; i < items.length; i += 1) {
      if (isObject(items[i]) && items[i].kind === 'bot') {
        out.push(items[i]);
      }
    }
    return out;
  }

  function isActive(item) {
    return item.state === 'working' || item.state === 'blocked' || item.state === 'waiting';
  }

  function isNeedsYou(item) {
    return item.state === 'blocked';
  }

  function isUnreadFinished(item) {
    return item.unread === true && (item.state === 'done' || item.state === 'failed');
  }

  function priorityOf(item) {
    if (item.state === 'blocked') {
      return 0;
    }
    if (item.state === 'waiting') {
      return 1;
    }
    if (isUnreadFinished(item)) {
      return 2;
    }
    if (item.state === 'working') {
      return 3;
    }
    return 4;
  }

  /* The worker is the single source of truth for ordering (sortMode is
   * resolved in the worker). Keep the snapshot order verbatim; priorityOf()
   * is only used to mark rows for visual styling. */
  function sortedItems(items) {
    return items.slice();
  }

  function formatElapsed(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    if (total < 60) {
      return total + 's';
    }
    var minutes = Math.floor(total / 60);
    var seconds = total % 60;
    if (minutes < 60) {
      return seconds > 0 ? minutes + 'm ' + (seconds < 10 ? '0' : '') + seconds + 's' : minutes + 'm';
    }
    var hours = Math.floor(minutes / 60);
    var remMinutes = minutes % 60;
    if (hours < 24) {
      return remMinutes > 0 ? hours + 'h ' + remMinutes + 'm' : hours + 'h';
    }
    var days = Math.floor(hours / 24);
    var remHours = hours % 24;
    return remHours > 0 ? days + 'd ' + remHours + 'h' : days + 'd';
  }

  function elapsedFor(item) {
    var base = typeof item.elapsedMs === 'number' && isFinite(item.elapsedMs) ? item.elapsedMs : 0;
    if (isActive(item)) {
      var drift = Math.max(0, Date.now() - state.receivedAtLocal);
      return base + drift;
    }
    return base;
  }

  function formatTokens(value) {
    if (typeof value !== 'number' || !isFinite(value) || value < 0) {
      return '';
    }
    if (value >= 1000000) {
      return (value / 1000000).toFixed(1) + 'M';
    }
    if (value >= 1000) {
      return (value / 1000).toFixed(1) + 'k';
    }
    return String(Math.round(value));
  }

  function groupCounts(items) {
    var counts = { needs: 0, waiting: 0, working: 0, done: 0, failed: 0 };
    for (var i = 0; i < items.length; i += 1) {
      var stateName = items[i].state;
      if (stateName === 'blocked') {
        counts.needs += 1;
      } else if (stateName === 'waiting') {
        counts.waiting += 1;
      } else if (stateName === 'working') {
        counts.working += 1;
      } else if (stateName === 'done') {
        counts.done += 1;
      } else if (stateName === 'failed') {
        counts.failed += 1;
      }
    }
    return counts;
  }

  function summaryText(snapshot, items) {
    var list = Array.isArray(items) ? items : islandItems(snapshot);
    if (!list.length) {
      return t('summaryTotal', { count: 0 });
    }
    var counts = groupCounts(list);
    var parts = [
      t('summaryWorking', { count: counts.working }),
      t('summaryConfirm', { count: counts.needs })
    ];
    if (counts.waiting > 0) {
      parts.push(t('summaryWaiting', { count: counts.waiting }));
    }
    parts.push(t('summaryDone', { count: counts.done }));
    if (counts.failed > 0) {
      parts.push(t('summaryFailed', { count: counts.failed }));
    }
    return parts.join(' · ');
  }

  function groupedItems(items) {
    var needs = [];
    var waiting = [];
    var working = [];
    var finished = [];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (item.state === 'blocked') {
        needs.push(item);
      } else if (item.state === 'waiting') {
        waiting.push(item);
      } else if (item.state === 'working') {
        working.push(item);
      } else {
        finished.push(item);
      }
    }
    return [
      { key: 'needs', title: t('groupNeeds'), items: needs },
      { key: 'waiting', title: t('groupWaiting'), items: waiting },
      { key: 'working', title: t('groupWorking'), items: working },
      { key: 'finished', title: t('groupFinished'), items: finished }
    ].filter(function (group) {
      return group.items.length > 0;
    });
  }

  function jump(id) {
    if (typeof id !== 'string' || id.length === 0) {
      return;
    }
    send({ type: 'jump', id: id });
  }

  function dismiss(id) {
    if (typeof id !== 'string' || id.length === 0) {
      return;
    }
    send({ type: 'dismiss', id: id });
  }

  function dismissAll() {
    send({ type: 'dismiss_all' });
  }

  /* ---------------- Avatar validation and painting ---------------- */

  function isValidAvatarKey(key) {
    return (
      typeof key === 'string' &&
      key.length > 0 &&
      key.length <= MAX_AVATAR_KEY_CHARS &&
      AVATAR_KEY_RE.test(key)
    );
  }

  function isValidAvatarBg(bg) {
    return typeof bg === 'string' && AVATAR_BG_RE.test(bg);
  }

  function isValidAvatarEmoji(value) {
    return (
      typeof value === 'string' &&
      value.length > 0 &&
      value.length <= MAX_AVATAR_EMOJI_CHARS &&
      !/[\u0000-\u001f\u007f]/.test(value)
    );
  }

  function isValidAvatarDataUri(uri) {
    return (
      typeof uri === 'string' &&
      uri.length > 0 &&
      uri.length <= MAX_AVATAR_DATA_URI_CHARS &&
      AVATAR_URI_RE.test(uri)
    );
  }

  function normalizeAgent(agent) {
    return typeof agent === 'string' ? agent.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  }

  function brandTokenFor(token) {
    if (!token) {
      return null;
    }
    if (hasOwn(BRAND_ALIASES, token)) {
      return BRAND_ALIASES[token];
    }
    // Linear guards before the version-suffix regex: versioned tokens end in a
    // digit and are short, so long or non-digit-ending tokens never reach the
    // pattern (mirrors resolveAgentBrandToken in src/agent-brand.ts).
    if (token.length > 64 || !/\d$/.test(token)) {
      return null;
    }
    var versioned = /^([a-z][a-z0-9]*?)(\d+)$/.exec(token);
    if (versioned && hasOwn(BRAND_ALIASES, versioned[1])) {
      return BRAND_ALIASES[versioned[1]];
    }
    return null;
  }

  function resolveBrandKey(agent) {
    if (typeof agent !== 'string') {
      return null;
    }
    var normalized = normalizeAgent(agent);
    if (!normalized) {
      return null;
    }
    if (hasOwn(BRAND_ALIASES, normalized)) {
      return BRAND_ALIASES[normalized];
    }
    var tokens = agent.toLowerCase().split(/[^a-z0-9]+/);
    for (var i = 0; i < tokens.length; i += 1) {
      if (!tokens[i]) {
        continue;
      }
      if (i + 1 < tokens.length && tokens[i + 1]) {
        var pair = brandTokenFor(tokens[i] + tokens[i + 1]);
        if (pair) {
          return pair;
        }
      }
      var resolved = brandTokenFor(tokens[i]);
      if (resolved) {
        return resolved;
      }
    }
    return null;
  }

  function brandSvgFor(agent) {
    var key = resolveBrandKey(agent);
    if (!key || !hasOwn(BRAND_ICONS, key)) {
      return null;
    }
    var icon = BRAND_ICONS[key];
    return {
      key: key,
      viewBox: icon.viewBox,
      markup: icon.markup,
      svg:
        '<svg class="brand-icon" viewBox="' +
        icon.viewBox +
        '" aria-hidden="true">' +
        icon.markup +
        '</svg>'
    };
  }

  function isBrandAvatarKey(key) {
    return typeof key === 'string' && key.indexOf('brand:') === 0;
  }

  function isFullBleedBrandKey(key) {
    return isBrandAvatarKey(key) && hasOwn(BRAND_FULL_BLEED, key.slice(6));
  }

  function avatarMode(item, name) {
    var key = isValidAvatarKey(item.avatarKey) ? item.avatarKey : null;
    var brandKey = isBrandAvatarKey(key);
    if (key && !failedAvatars[key]) {
      var uri = avatarCache[key];
      if (isValidAvatarDataUri(uri)) {
        if (brandKey) {
          return {
            kind: 'brand-image',
            key: key,
            uri: uri,
            bg: isValidAvatarBg(item.avatarBg) ? item.avatarBg : '',
            fullBleed: isFullBleedBrandKey(key)
          };
        }
        return {
          kind: 'image',
          key: key,
          uri: uri,
          bg: isValidAvatarBg(item.avatarBg) ? item.avatarBg : DEFAULT_AVATAR_BG
        };
      }
    }
    if (isValidAvatarEmoji(item.avatarEmoji)) {
      return { kind: 'emoji', text: item.avatarEmoji };
    }
    if (brandKey && !failedAvatars[key]) {
      /* Brand PNG data URI not delivered yet: neutral placeholder (never the
         legacy hand-drawn glyph); setAvatar() repaints once it arrives. */
      return { kind: 'brand-pending', key: key, text: initialOf(name) };
    }
    if (item.kind === 'bot') {
      /* Remote Bots without an override/auto avatar use a stable server-colour
         + Bot-initial placeholder; local Bots keep the dedicated glyph. */
      var serverKey = remoteServerKey(item);
      if (serverKey) {
        return {
          kind: 'remote-initial',
          text: initialOf(placeholderLabel(item)),
          bg: colorForServer(serverKey)
        };
      }
      /* A structured terminal Agent pane merged with a Bot chat arrives
         normalized as kind:'bot' with source:'terminal'; keep its own Agent
         SVG brand (matching the console panel) before the Bot fallback. */
      if (item.source === 'terminal' && item.agent) {
        var mergedBrand = brandSvgFor(item.agent);
        if (mergedBrand) {
          return { kind: 'brand', key: mergedBrand.key, svg: mergedBrand.svg };
        }
      }
      return { kind: 'bot-fallback' };
    }
    var brand = brandSvgFor(item.agent);
    if (brand) {
      return { kind: 'brand', key: brand.key, svg: brand.svg };
    }
    return { kind: 'initial', text: initialOf(name), bg: colorFor(name) };
  }

  function appendAvatarImage(container, item, name, isRow, mode) {
    var img = el('img', 'avatar-img');
    img.setAttribute('src', mode.uri);
    img.setAttribute('alt', '');
    img.setAttribute('draggable', 'false');
    img.addEventListener('error', function () {
      failedAvatars[mode.key] = true;
      paintAvatar(container, item, name, isRow);
    });
    container.appendChild(img);
  }

  function paintAvatar(container, item, name, isRow) {
    var dot = isRow ? container.querySelector('.row-dot') : null;
    container.textContent = '';
    var baseClass = isRow ? 'row-avatar' : 'avatar';
    container.className = baseClass;
    container.style.backgroundColor = '';
    var mode = avatarMode(item, name);
    if (mode.kind === 'image') {
      container.setAttribute('data-avatar-key', mode.key);
      container.style.backgroundColor = mode.bg;
      appendAvatarImage(container, item, name, isRow, mode);
    } else if (mode.kind === 'brand-image') {
      container.setAttribute('data-avatar-key', mode.key);
      container.className = baseClass + ' avatar-brand-img' + (mode.fullBleed ? ' avatar-brand-fullbleed' : '');
      if (mode.bg) {
        container.style.backgroundColor = mode.bg;
      }
      appendAvatarImage(container, item, name, isRow, mode);
    } else if (mode.kind === 'emoji') {
      container.setAttribute('data-avatar-key', '');
      container.className = baseClass + ' avatar-emoji';
      container.style.backgroundColor = 'transparent';
      container.appendChild(el('span', 'avatar-glyph', mode.text));
    } else if (mode.kind === 'brand') {
      container.setAttribute('data-avatar-key', '');
      container.className = baseClass + ' avatar-brand';
      var brand = el('span', 'avatar-glyph');
      brand.innerHTML = mode.svg;
      container.appendChild(brand);
    } else if (mode.kind === 'brand-pending') {
      container.setAttribute('data-avatar-key', mode.key);
      container.className = baseClass + ' avatar-brand-pending';
      container.appendChild(el('span', 'avatar-glyph', mode.text));
    } else if (mode.kind === 'remote-initial') {
      container.setAttribute('data-avatar-key', '');
      container.className = baseClass + ' avatar-remote-initial';
      container.style.backgroundColor = mode.bg;
      container.appendChild(el('span', 'avatar-glyph', mode.text));
    } else if (mode.kind === 'bot-fallback') {
      container.setAttribute('data-avatar-key', '');
      container.className = baseClass + ' avatar-bot-fallback';
      container.style.backgroundColor = '';
      var botGlyph = el('span', 'avatar-glyph');
      botGlyph.innerHTML = BOT_FALLBACK_SVG;
      container.appendChild(botGlyph);
    } else {
      container.setAttribute('data-avatar-key', '');
      container.style.backgroundColor = mode.bg;
      container.appendChild(el('span', 'avatar-glyph', mode.text));
    }
    container.__avatarInfo = { item: item, name: name, isRow: isRow };
    if (dot) {
      container.appendChild(dot);
    }
  }

  function repaintAvatarsFor(key) {
    var nodes = [];
    var slots = shell.querySelectorAll('.avatar');
    var rows = shell.querySelectorAll('.row-avatar');
    for (var i = 0; i < slots.length; i += 1) {
      nodes.push(slots[i]);
    }
    for (var j = 0; j < rows.length; j += 1) {
      nodes.push(rows[j]);
    }
    for (var k = 0; k < nodes.length; k += 1) {
      var info = nodes[k].__avatarInfo;
      if (!info) {
        continue;
      }
      if (info.item && info.item.avatarKey === key) {
        var newName = displayName(info.item);
        paintAvatar(nodes[k], info.item, newName, info.isRow);
        var nameEl = nodes[k].__rowNameEl;
        if (nameEl) {
          nameEl.textContent = newName;
        }
        var slotHost = nodes[k].__slotHost;
        if (slotHost) {
          var label = newName + ' · ' + taskTitle(info.item);
          slotHost.setAttribute('aria-label', label);
          slotHost.title = label;
        }
      }
    }
  }

  function setAvatar(key, dataUri) {
    if (!isValidAvatarKey(key) || !isValidAvatarDataUri(dataUri)) {
      return false;
    }
    avatarCache[key] = dataUri;
    delete failedAvatars[key];
    repaintAvatarsFor(key);
    return true;
  }

  /* ---------------- Layout scale and card side ---------------- */

  function setCssVar(name, value) {
    if (shell.style && typeof shell.style.setProperty === 'function') {
      shell.style.setProperty(name, value);
    } else if (shell.style) {
      shell.style[name] = value;
    }
  }

  function setShellFlag(name, enabled) {
    if (!shell) {
      return;
    }
    if (
      shell.classList &&
      typeof shell.classList.add === 'function' &&
      typeof shell.classList.remove === 'function'
    ) {
      if (enabled) {
        shell.classList.add(name);
      } else {
        shell.classList.remove(name);
      }
      return;
    }
    if (typeof shell.className === 'string') {
      var parts = shell.className.split(/\s+/).filter(Boolean);
      var index = parts.indexOf(name);
      if (enabled && index === -1) {
        parts.push(name);
      } else if (!enabled && index !== -1) {
        parts.splice(index, 1);
      }
      shell.className = parts.join(' ');
    }
  }

  function metricNumber(metrics, names, fallback) {
    for (var i = 0; i < names.length; i += 1) {
      if (hasOwn(metrics, names[i])) {
        var value = metrics[names[i]];
        if (typeof value === 'number' && isFinite(value) && value > 0 && value <= 4000) {
          return value;
        }
      }
    }
    return fallback;
  }

  function metricNonNegative(metrics, names, fallback) {
    for (var i = 0; i < names.length; i += 1) {
      if (hasOwn(metrics, names[i])) {
        var value = metrics[names[i]];
        if (typeof value === 'number' && isFinite(value) && value >= 0 && value <= 4000) {
          return value;
        }
      }
    }
    return fallback;
  }

  function metricOptionalNonNegative(metrics, names) {
    var missing = -1;
    var value = metricNonNegative(metrics, names, missing);
    return value === missing ? null : value;
  }

  function applyCapsuleOffset(cssVar, flag, value) {
    if (value === null) {
      setCssVar(cssVar, '');
      setShellFlag(flag, false);
      return;
    }
    setCssVar(cssVar, value + 'px');
    setShellFlag(flag, true);
  }

  function applyMetrics(payload) {
    var metrics = isObject(payload.metrics) ? payload.metrics : {};
    var thickness = metricNumber(metrics, ['capsuleThickness', 'capsule_thickness'], DEFAULT_METRICS.capsuleThickness);
    var pad = metricNumber(metrics, ['capsulePad', 'capsule_pad'], DEFAULT_METRICS.capsulePad);
    var slot = metricNumber(metrics, ['slot', 'slotSize', 'slot_size'], DEFAULT_METRICS.slot);
    var avatar = metricNumber(metrics, ['avatar', 'avatarSize', 'avatar_size'], DEFAULT_METRICS.avatar);
    var idleSlot = metricNumber(metrics, ['idleSlot', 'idle_slot'], DEFAULT_METRICS.idleSlot);
    var badge = metricNumber(metrics, ['badge', 'badgeSize', 'badge_size'], DEFAULT_METRICS.badge);
    var shadowPad = metricNumber(metrics, ['shadowPad', 'shadow_pad'], DEFAULT_METRICS.shadowPad);
    var padTop = metricNonNegative(metrics, ['padTop', 'pad_top'], shadowPad);
    var padRight = metricNonNegative(metrics, ['padRight', 'pad_right'], shadowPad);
    var padBottom = metricNonNegative(metrics, ['padBottom', 'pad_bottom'], shadowPad);
    var padLeft = metricNonNegative(metrics, ['padLeft', 'pad_left'], shadowPad);
    var capsuleOffsetX = metricOptionalNonNegative(metrics, ['capsuleOffsetX', 'capsule_offset_x']);
    var capsuleOffsetY = metricOptionalNonNegative(metrics, ['capsuleOffsetY', 'capsule_offset_y']);
    var cardGap = metricNumber(metrics, ['cardGap', 'card_gap'], DEFAULT_METRICS.cardGap);
    var edgeMargin = metricNumber(metrics, ['edgeMargin', 'edge_margin'], DEFAULT_METRICS.edgeMargin);
    var cardWidth = metricNumber(metrics, ['cardWidth', 'card_width'], DEFAULT_METRICS.cardWidth);
    var cardHeight = metricNumber(metrics, ['cardHeight', 'card_height'], DEFAULT_METRICS.cardHeight);
    var cardScale = metricNumber(metrics, ['cardScale', 'card_scale'], DEFAULT_METRICS.cardScale);
    setCssVar('--capsule-thickness', thickness + 'px');
    setCssVar('--capsule-pad', pad + 'px');
    setCssVar('--slot-size', slot + 'px');
    setCssVar('--avatar-size', avatar + 'px');
    setCssVar('--idle-slot', idleSlot + 'px');
    setCssVar('--badge-size', badge + 'px');
    setCssVar('--shadow-pad', shadowPad + 'px');
    setCssVar('--pad-top', padTop + 'px');
    setCssVar('--pad-right', padRight + 'px');
    setCssVar('--pad-bottom', padBottom + 'px');
    setCssVar('--pad-left', padLeft + 'px');
    applyCapsuleOffset('--capsule-offset-x', 'has-capsule-offset-x', capsuleOffsetX);
    applyCapsuleOffset('--capsule-offset-y', 'has-capsule-offset-y', capsuleOffsetY);
    setCssVar('--card-gap', cardGap + 'px');
    setCssVar('--edge-margin', edgeMargin + 'px');
    setCssVar('--card-width', cardWidth + 'px');
    setCssVar('--card-height', cardHeight + 'px');
    setCssVar('--card-scale', String(cardScale));
  }

  function defaultCardSide(edge) {
    if (edge === 'left') {
      return 'right';
    }
    if (edge === 'top') {
      return 'bottom';
    }
    if (edge === 'bottom') {
      return 'top';
    }
    return 'left';
  }

  function validCardSide(value) {
    return value === 'left' || value === 'right' || value === 'top' || value === 'bottom';
  }

  function safePosition(value) {
    if (
      isObject(value) &&
      typeof value.x === 'number' &&
      typeof value.y === 'number' &&
      isFinite(value.x) &&
      isFinite(value.y) &&
      Math.abs(value.x) <= 100000 &&
      Math.abs(value.y) <= 100000
    ) {
      return { x: value.x, y: value.y };
    }
    return null;
  }

  function positionKey(position) {
    if (!position) {
      return 'null';
    }
    return position.x + ',' + position.y;
  }

  /* ---------------- Capsule rendering ---------------- */

  function buildSlot(item) {
    var name = displayName(item);
    var slot = el('button', 'slot');
    slot.type = 'button';
    slot.setAttribute('data-id', item.id);
    slot.setAttribute('data-state', item.state);
    slot.setAttribute('data-unread', item.unread ? 'true' : 'false');
    slot.setAttribute('aria-label', name + ' · ' + taskTitle(item));
    slot.title = name + ' · ' + taskTitle(item);
    slot.innerHTML = SVG_TEMPLATE;

    var avatar = el('span', 'avatar');
    paintAvatar(avatar, item, name, false);
    avatar.__slotHost = slot;
    slot.appendChild(avatar);

    if (item.state === 'done' && item.unread) {
      var check = el('span', 'badge', '✓');
      check.setAttribute('data-kind', 'check');
      slot.appendChild(check);
    } else if (item.state === 'done') {
      var doneDot = el('span', 'badge');
      doneDot.setAttribute('data-kind', 'dot');
      slot.appendChild(doneDot);
    } else if (item.state === 'failed') {
      var fail = el('span', 'badge', '!');
      fail.setAttribute('data-kind', 'fail');
      slot.appendChild(fail);
    } else if (isNeedsYou(item)) {
      var warn = el('span', 'badge');
      warn.setAttribute('data-kind', 'dot');
      slot.appendChild(warn);
    }

    slot.addEventListener('click', function (event) {
      event.stopPropagation();
      if (consumeSuppressedClick(event)) {
        return;
      }
      jump(item.id);
    });
    return slot;
  }

  function capsuleMaxOffset(itemCount) {
    return Math.max(0, itemCount - MAX_CAPSULE_ITEMS);
  }

  function clampCapsuleOffset(itemCount) {
    if (!isFinite(capsuleScrollOffset)) {
      capsuleScrollOffset = 0;
    }
    capsuleScrollOffset = Math.max(0, Math.min(capsuleMaxOffset(itemCount), Math.round(capsuleScrollOffset)));
    return capsuleScrollOffset;
  }

  function renderCapsule(items) {
    var count = items.length;
    var offset = clampCapsuleOffset(count);
    var shown = items.slice(offset, offset + MAX_CAPSULE_ITEMS);
    // Capsule signature intentionally excludes `expanded` so click expand or
    // collapse never clears/rebuilds `#capsule` and never repaints its GPU layer.
    // JSON.stringify avoids delimiter collisions and covers every field read by
    // buildSlot / avatarMode / paintAvatar on both macOS and Windows.
    var sigParts = [state.language, count, offset];
    for (var s = 0; s < shown.length; s += 1) {
      var it = shown[s];
      sigParts.push([
        it.id,
        it.kind,
        it.state,
        it.unread === true,
        it.agent,
        it.botName,
        it.workspaceName,
        it.hostLabel,
        it.avatarKey,
        it.avatarBg,
        it.avatarEmoji,
        displayName(it),
        taskTitle(it)
      ]);
    }
    var sig = JSON.stringify(sigParts);
    if (sig === lastCapsuleSignature) {
      return;
    }
    lastCapsuleSignature = sig;

    capsule.textContent = '';

    var grip = el('div', 'drag-handle');
    grip.setAttribute('aria-hidden', 'true');
    capsule.appendChild(grip);

    if (items.length === 0) {
      var idle = el('div', 'idle');
      idle.appendChild(el('i'));
      idle.appendChild(el('i'));
      idle.appendChild(el('i'));
      capsule.appendChild(idle);
      clampCapsuleOffset(0);
      return;
    }

    clampCapsuleOffset(items.length);
    for (var i = 0; i < shown.length; i += 1) {
      capsule.appendChild(buildSlot(shown[i]));
    }
    if (items.length > MAX_CAPSULE_ITEMS) {
      var atBottom = capsuleScrollOffset >= capsuleMaxOffset(items.length);
      var remaining = items.length - (capsuleScrollOffset + MAX_CAPSULE_ITEMS);
      var overflow = el('button', 'overflow', atBottom ? '▲' : '+' + remaining);
      overflow.type = 'button';
      var overflowLabel = atBottom
        ? t('overflowBottom')
        : t('overflowMore', { count: remaining });
      overflow.title = overflowLabel;
      overflow.setAttribute('aria-label', overflowLabel);
      overflow.addEventListener('click', function (event) {
        if (typeof event.stopPropagation === 'function') {
          event.stopPropagation();
        }
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        if (consumeSuppressedClick(event)) {
          return;
        }
        if (shell.getAttribute('data-phase') === 'collapsing') {
          send({ type: 'hover', hovered: true, manual: true });
        } else {
          send({ type: 'hover', hovered: !state.expanded, manual: true });
        }
      });
      capsule.appendChild(overflow);
    }
  }

  function currentSortedItems() {
    return sortedItems(islandItems(state.snapshot));
  }

  function scrollCapsule(deltaY, deltaX) {
    var items = currentSortedItems();
    if (items.length <= MAX_CAPSULE_ITEMS) {
      return false;
    }
    var delta = typeof deltaY === 'number' && deltaY !== 0 ? deltaY : deltaX;
    if (typeof delta !== 'number' || delta === 0 || !isFinite(delta)) {
      return false;
    }
    var next = Math.max(
      0,
      Math.min(capsuleMaxOffset(items.length), capsuleScrollOffset + (delta > 0 ? 1 : -1))
    );
    if (next === capsuleScrollOffset) {
      return false;
    }
    capsuleScrollOffset = next;
    renderCapsule(items);
    return true;
  }

  /* ---------------- Card rendering ---------------- */

  function buildRow(item) {
    var name = displayName(item);
    var row = el('div', 'row');
    row.setAttribute('data-id', item.id);
    row.setAttribute('data-state', item.state);
    row.setAttribute('data-unread', item.unread ? 'true' : 'false');
    row.setAttribute('data-priority', String(priorityOf(item)));
    row.setAttribute('role', 'button');
    row.tabIndex = 0;

    var main = el('div', 'row-main');
    main.appendChild(el('span', 'row-state-bar'));
    var avatar = el('div', 'row-avatar');
    var dot = el('span', 'row-dot');
    avatar.appendChild(dot);
    paintAvatar(avatar, item, name, true);
    main.appendChild(avatar);

    var body = el('div', 'row-body');
    var top = el('div', 'row-top');
    var nameEl = el('span', 'row-name', name);
    avatar.__rowNameEl = nameEl;
    top.appendChild(nameEl);
    var time = el('span', 'row-time', formatElapsed(elapsedFor(item)));
    top.appendChild(time);
    body.appendChild(top);

    /* Project names are shown in full (wrap, never ellipsis); the task title
       stays a single ellipsised line below it. */
    var project = textOr(item.workspaceName, '');
    if (project) {
      body.appendChild(el('div', 'row-project', project));
    }
    body.appendChild(el('div', 'row-title', taskTitle(item)));

    var question = textOr(item.question, '');
    if (question && (isNeedsYou(item) || item.kind === 'bot')) {
      var questionBubble = el('div', 'row-question');
      questionBubble.title = question;
      questionBubble.appendChild(el('div', 'row-question-text', question));
      body.appendChild(questionBubble);
    }
    main.appendChild(body);

    if (isUnreadFinished(item)) {
      var dismissBtn = el('button', 'row-dismiss', '×');
      dismissBtn.type = 'button';
      dismissBtn.title = t('dismissRow');
      dismissBtn.setAttribute('aria-label', t('dismissRow'));
      dismissBtn.addEventListener('click', function (event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        dismiss(item.id);
      });
      main.appendChild(dismissBtn);
    }
    row.appendChild(main);

    /* Inline secondary details expand directly below this row inside the card
       list scroller (never an overlay; the fixed-size card never resizes). */
    var detail = el('div', 'row-detail');
    detail.hidden = true;
    var detailProject = textOr(item.workspaceName, '') || textOr(item.subtitle, '') || '—';
    var detailLine = el('div', 'row-detail-line');
    detailLine.appendChild(el('span', 'row-detail-label', t('inlineProject')));
    detailLine.appendChild(el('span', 'row-detail-value', detailProject));
    detail.appendChild(detailLine);
    var recent = textOr(item.question, '') || textOr(item.subtitle, '') || taskTitle(item);
    var recentLine = el('div', 'row-detail-line row-detail-recent');
    recentLine.appendChild(el('span', 'row-detail-label', t('inlineRecent')));
    recentLine.appendChild(el('span', 'row-detail-value', recent));
    detail.appendChild(recentLine);
    if (item.hostLabel) {
      var remoteLine = el('div', 'row-detail-line');
      remoteLine.appendChild(el('span', 'row-detail-label', t('inlineRemote')));
      remoteLine.appendChild(el('span', 'row-detail-value', item.hostLabel));
      detail.appendChild(remoteLine);
    }
    var metaParts = [];
    if (typeof item.messageCount === 'number' && isFinite(item.messageCount) && item.messageCount > 0) {
      var messageCount = Math.round(item.messageCount);
      metaParts.push(tc('messagesOne', 'messagesMany', messageCount, { count: messageCount }));
    }
    var tokens = formatTokens(item.tokens);
    if (tokens) {
      metaParts.push(t('inlineTokens') + ' ' + tokens);
    }
    if (metaParts.length > 0) {
      detail.appendChild(el('div', 'row-meta', metaParts.join(' · ')));
    }
    row.appendChild(detail);

    function onActivate(event) {
      if (event.type === 'keydown') {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
      }
      jump(item.id);
    }
    row.addEventListener('click', onActivate);
    row.addEventListener('keydown', onActivate);

    function showDetail(on) {
      detail.hidden = !on;
      row.setAttribute('data-hover', on ? 'true' : 'false');
      clampCardScroll();
    }
    row.addEventListener('mouseenter', function () {
      showDetail(true);
    });
    row.addEventListener('mouseleave', function () {
      showDetail(false);
    });
    row.addEventListener('pointerenter', function () {
      showDetail(true);
    });
    row.addEventListener('pointerleave', function () {
      showDetail(false);
    });
    return row;
  }

  /* ---------------- Card DOM coordination ----------------
     The details card keeps its `.card-list` scroller and row nodes alive
     across state pushes so hover scrolling is never reset to the top. Rows are
     keyed by `item.id`; unchanged rows keep their exact node (and focus), and
     any scroll offset is restored and clamped after the list changes. */

  function listChildren(parent) {
    var children = parent && parent.children;
    var out = [];
    if (!children) {
      return out;
    }
    for (var i = 0; i < children.length; i += 1) {
      out.push(children[i]);
    }
    return out;
  }

  function sameNodeOrder(current, desired) {
    if (current.length !== desired.length) {
      return false;
    }
    for (var i = 0; i < desired.length; i += 1) {
      if (current[i] !== desired[i]) {
        return false;
      }
    }
    return true;
  }

  function removeChildNode(parent, node) {
    if (!parent || !node) {
      return;
    }
    if (typeof parent.removeChild === 'function') {
      try {
        parent.removeChild(node);
      } catch (err) {
        /* Node already detached. */
      }
      return;
    }
    if (Array.isArray(parent.children)) {
      for (var i = parent.children.length - 1; i >= 0; i -= 1) {
        if (parent.children[i] === node) {
          parent.children.splice(i, 1);
        }
      }
    }
  }

  function insertBeforeNode(parent, node, ref) {
    if (!parent || !node) {
      return;
    }
    if (typeof parent.insertBefore === 'function') {
      parent.insertBefore(node, ref || null);
      return;
    }
    if (Array.isArray(parent.children)) {
      var kids = parent.children;
      for (var i = kids.length - 1; i >= 0; i -= 1) {
        if (kids[i] === node) {
          kids.splice(i, 1);
        }
      }
      var refIndex = ref ? kids.indexOf(ref) : -1;
      if (refIndex >= 0) {
        kids.splice(refIndex, 0, node);
      } else {
        kids.push(node);
      }
      return;
    }
    parent.appendChild(node);
  }

  /* Reorder/insert only the nodes that are out of place, leaving correctly
     positioned nodes untouched so they never lose scroll or focus state. */
  function ensureOrder(parent, desired) {
    if (sameNodeOrder(listChildren(parent), desired)) {
      return false;
    }
    for (var i = desired.length - 1; i >= 0; i -= 1) {
      var node = desired[i];
      var ref = i + 1 < desired.length ? desired[i + 1] : null;
      var current = listChildren(parent);
      var index = current.indexOf(node);
      var nextNode = index >= 0 && index + 1 < current.length ? current[index + 1] : null;
      if (index < 0 || nextNode !== ref) {
        insertBeforeNode(parent, node, ref);
      }
    }
    return true;
  }

  function syncChildren(parent, desired) {
    var current = listChildren(parent);
    var mutated = false;
    for (var i = current.length - 1; i >= 0; i -= 1) {
      if (desired.indexOf(current[i]) === -1) {
        removeChildNode(parent, current[i]);
        mutated = true;
      }
    }
    if (ensureOrder(parent, desired)) {
      mutated = true;
    }
    return mutated;
  }

  function readScrollTop(list) {
    if (!list) {
      return null;
    }
    var value = list.scrollTop;
    return typeof value === 'number' && isFinite(value) ? value : null;
  }

  function restoreListScroll(list, top) {
    if (!list || typeof top !== 'number' || !isFinite(top)) {
      return;
    }
    var max = null;
    if (
      typeof list.scrollHeight === 'number' &&
      isFinite(list.scrollHeight) &&
      typeof list.clientHeight === 'number' &&
      isFinite(list.clientHeight)
    ) {
      max = Math.max(0, list.scrollHeight - list.clientHeight);
    }
    var next = Math.max(0, top);
    if (max !== null) {
      next = Math.min(next, max);
    }
    list.scrollTop = next;
  }

  /* Fields buildRow() renders. Active items refresh their elapsed label from
     the 1s tick (and after each push), so only terminal elapsed values are
     part of the row signature. */
  function rowSignature(item) {
    return JSON.stringify([
      state.language,
      item.id,
      item.kind,
      item.state,
      item.unread === true,
      item.title,
      item.subtitle,
      item.agent,
      item.workspaceName,
      item.botName,
      item.hostLabel,
      item.question,
      item.tokens,
      item.messageCount,
      item.avatarKey,
      item.avatarBg,
      item.avatarEmoji,
      isActive(item) ? null : item.elapsedMs
    ]);
  }

  function focusedRowFrom(rows) {
    if (typeof document === 'undefined' || !document.activeElement) {
      return null;
    }
    var active = document.activeElement;
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (row === active || (typeof row.contains === 'function' && row.contains(active))) {
        return row;
      }
    }
    return null;
  }

  function replacementForRow(replacements, row) {
    for (var i = 0; i < replacements.length; i += 1) {
      if (replacements[i].from === row) {
        return replacements[i].to;
      }
    }
    return null;
  }

  function clampCardScroll() {
    var list = cardParts.list;
    if (!list) {
      return;
    }
    var top = readScrollTop(list);
    if (top === null) {
      return;
    }
    restoreListScroll(list, top);
    var after = readScrollTop(list);
    if (after !== null) {
      cardScrollMemory = after;
    }
  }

  function groupNodeFor(list, key) {
    var children = listChildren(list);
    for (var i = 0; i < children.length; i += 1) {
      if (children[i].getAttribute && children[i].getAttribute('data-group') === key) {
        return children[i];
      }
    }
    return null;
  }

  function buildCardGroup(group) {
    var section = el('div', 'card-group');
    section.setAttribute('data-group', group.key);
    var isFinished = group.key === 'finished';
    var head = el(isFinished ? 'button' : 'div', isFinished ? 'card-group-head card-group-toggle' : 'card-group-head');
    if (isFinished) {
      head.type = 'button';
      head.setAttribute('data-group-toggle', 'finished');
      head.setAttribute('aria-controls', 'card-group-body-finished');
      head.addEventListener('click', function (event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        finishedExpanded = !finishedExpanded;
        render();
      });
    }
    head.appendChild(el('span', 'card-group-title', group.title));
    head.appendChild(el('span', 'card-group-count', String(group.items.length)));
    var body = el('div', 'card-group-body');
    if (isFinished) {
      body.setAttribute('id', 'card-group-body-finished');
    }
    section.appendChild(head);
    section.appendChild(body);
    return section;
  }

  function updateCardGroupHead(section, group) {
    var isFinished = group.key === 'finished';
    var head = section.querySelector('.card-group-head');
    if (head) {
      var title = head.querySelector('.card-group-title');
      if (title && title.textContent !== group.title) {
        title.textContent = group.title;
      }
      var count = head.querySelector('.card-group-count');
      if (count && count.textContent !== String(group.items.length)) {
        count.textContent = String(group.items.length);
      }
      if (isFinished) {
        head.setAttribute('aria-expanded', finishedExpanded ? 'true' : 'false');
        head.setAttribute('aria-label', t('toggleGroup', { label: group.title, count: group.items.length }));
      }
    }
    section.setAttribute('data-count', String(group.items.length));
    if (isFinished) {
      section.setAttribute('data-collapsed', finishedExpanded ? 'false' : 'true');
    }
    var body = section.querySelector('.card-group-body');
    if (body && isFinished) {
      body.hidden = !finishedExpanded;
    }
  }

  function reconcileCardList(list, groups, restoreTop) {
    var existing = listChildren(list);
    var liveScrollTop = readScrollTop(list);
    var targetScrollTop =
      typeof restoreTop === 'number' && isFinite(restoreTop) ? restoreTop : liveScrollTop;

    var existingRows = Array.from(list.querySelectorAll('.row'));
    var focusedRow = focusedRowFrom(existingRows);

    var rowsById = Object.create(null);
    for (var i = 0; i < existingRows.length; i += 1) {
      var existingId = existingRows[i].getAttribute('data-id');
      if (typeof existingId !== 'string') {
        continue;
      }
      if (!hasOwn(rowsById, existingId)) {
        rowsById[existingId] = [];
      }
      rowsById[existingId].push(existingRows[i]);
    }

    var replacements = [];
    var desiredSections = [];
    for (var g = 0; g < groups.length; g += 1) {
      var group = groups[g];
      var section = groupNodeFor(list, group.key);
      if (!section) {
        section = buildCardGroup(group);
      }
      updateCardGroupHead(section, group);
      var body = section.querySelector('.card-group-body');
      var desiredRows = [];
      for (var j = 0; j < group.items.length; j += 1) {
        var item = group.items[j];
        var signature = rowSignature(item);
        var queue = hasOwn(rowsById, item.id) ? rowsById[item.id] : null;
        var reusable = queue && queue.length > 0 ? queue.shift() : null;
        if (reusable && reusable.__rowSignature === signature) {
          desiredRows.push(reusable);
          continue;
        }
        var row = buildRow(item);
        row.__rowSignature = signature;
        desiredRows.push(row);
        if (reusable) {
          replacements.push({ from: reusable, to: row });
        }
      }
      if (body) {
        syncChildren(body, desiredRows);
      }
      desiredSections.push(section);
    }

    syncChildren(list, desiredSections);

    // Remove any leftover rows that are no longer rendered.
    var leftover = Array.from(list.querySelectorAll('.row'));
    for (var r = leftover.length - 1; r >= 0; r -= 1) {
      if (leftover[r].getAttribute('data-id') === null) {
        removeChildNode(list, leftover[r]);
      }
    }

    // Always clamp the remembered scroll offset to the current range after
    // group/row reconciliation (inline detail height changes also clamp).
    restoreListScroll(list, targetScrollTop);

    if (focusedRow) {
      var allRows = Array.from(list.querySelectorAll('.row'));
      var focusTarget = allRows.indexOf(focusedRow) >= 0 ? focusedRow : null;
      if (!focusTarget) {
        focusTarget = replacementForRow(replacements, focusedRow);
      }
      if (focusTarget && typeof focusTarget.focus === 'function') {
        var activeNow = typeof document !== 'undefined' ? document.activeElement : null;
        var stillFocused =
          activeNow &&
          (activeNow === focusTarget ||
            (typeof focusTarget.contains === 'function' && focusTarget.contains(activeNow)));
        if (!stillFocused) {
          try {
            focusTarget.focus({ preventScroll: true });
          } catch (err) {
            focusTarget.focus();
          }
          if (typeof targetScrollTop === 'number' && isFinite(targetScrollTop)) {
            restoreListScroll(list, targetScrollTop);
          }
        }
      }
    }

    var afterScrollTop = readScrollTop(list);
    if (afterScrollTop !== null) {
      cardScrollMemory = afterScrollTop;
    }
  }

  function renderCardHead(snapshot, items) {
    var head = cardParts.head;
    if (!head) {
      head = el('div', 'card-head');
      cardParts.head = head;
    }
    head.textContent = '';
    head.appendChild(el('div', 'card-title', 'Agent Island'));
    head.appendChild(el('div', 'card-summary', summaryText(snapshot, items)));

    var unreadCount = 0;
    for (var i = 0; i < items.length; i += 1) {
      if (isUnreadFinished(items[i])) {
        unreadCount += 1;
      }
    }
    if (unreadCount > 0) {
      var clear = el('button', 'clear-all', t('clearAll'));
      clear.type = 'button';
      clear.addEventListener('click', function (event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        dismissAll();
      });
      head.appendChild(clear);
    }
    return head;
  }

  function renderCard(snapshot, items) {
    var head = renderCardHead(snapshot, items);
    var restoreTop = pendingScrollRestore;
    pendingScrollRestore = null;
    var list = null;
    var empty = null;

    if (items.length === 0) {
      // Non-empty -> empty: drop the old list (and scroll memory) entirely.
      cardParts.list = null;
      cardScrollMemory = null;
      restoreTop = null;
      if (!cardParts.empty) {
        cardParts.empty = el('div', 'card-empty', t('empty'));
      }
      empty = cardParts.empty;
    } else {
      if (!cardParts.list) {
        cardParts.list = el('div', 'card-list');
      }
      list = cardParts.list;
      reconcileCardList(list, groupedItems(items), restoreTop);
    }

    var foot = null;
    if (!state.monitorBot) {
      if (!cardParts.foot) {
        cardParts.foot = el('div', 'card-foot', t('botOff'));
      }
      foot = cardParts.foot;
    }

    var desired = [head];
    if (list) {
      desired.push(list);
    } else if (empty) {
      desired.push(empty);
    }
    if (foot) {
      desired.push(foot);
    }
    syncChildren(card, desired);
    refreshElapsed();
  }

  /* ---------------- Toast for newly completed items ---------------- */

  function detectNewCompletions(items) {
    if (!seenItems) {
      return [];
    }
    var fresh = [];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (item.state === 'done' && item.unread === true) {
        var prev = hasOwn(seenItems, item.id) ? seenItems[item.id] : null;
        if (!prev || prev.state !== 'done' || prev.unread !== true) {
          fresh.push(item);
        }
      }
    }
    return fresh;
  }

  function showToast() {
    toastEl.hidden = false;
    toastEl.textContent = t('toastDone');
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(function () {
      toastEl.hidden = true;
      toastTimer = null;
    }, TOAST_DURATION_MS);
  }

  /* ---------------- Render ---------------- */

  function render() {
    shell.setAttribute('data-theme', state.theme);
    shell.setAttribute('data-edge', state.dockEdge);
    shell.setAttribute('data-card-side', state.cardSide);
    shell.setAttribute('data-expanded', state.expanded ? 'true' : 'false');
    shell.setAttribute('data-visible', state.visible ? 'true' : 'false');
    if (toggleButton && typeof toggleButton.setAttribute === 'function') {
      toggleButton.setAttribute('aria-expanded', state.expanded ? 'true' : 'false');
      toggleButton.setAttribute('aria-controls', 'card');
    }

    var snapshot = state.snapshot;
    var items = sortedItems(islandItems(snapshot));
    clampCapsuleOffset(items.length);

    renderCapsule(items);

    // Keep the card mounted for compositing. The `hidden` boolean preserves
    // scroll-memory / state checks; native phase CSS controls visual hiding,
    // while aria-hidden and inert handle accessibility and focus isolation.
    // Capture the focused descendant and move focus to the capsule BEFORE
    // applying inert/aria-hidden: a real engine may synchronously evict focus
    // from an inert subtree, which would otherwise skip capsule.focus().
    var activeInCard = null;
    if (!state.expanded && document.activeElement) {
      var active = document.activeElement;
      if (active === card || (typeof card.contains === 'function' && card.contains(active))) {
        activeInCard = active;
      }
    }
    if (activeInCard) {
      if (typeof activeInCard.blur === 'function') {
        activeInCard.blur();
      }
      if (state.visible && capsule && typeof capsule.focus === 'function') {
        try {
          capsule.focus({ preventScroll: true });
        } catch (err) {
          try {
            capsule.focus();
          } catch (fallbackErr) {
            /* Focus is best-effort on teardown. */
          }
        }
      }
    }
    card.setAttribute('aria-hidden', state.expanded ? 'false' : 'true');
    card.inert = !state.expanded;
    if (state.expanded) {
      card.hidden = false;
      renderCard(snapshot, items);
    } else {
      if (!card.hidden && cardParts.list) {
        var top = readScrollTop(cardParts.list);
        if (top !== null) {
          cardScrollMemory = top;
        }
        pendingScrollRestore = cardScrollMemory;
      }
      card.hidden = true;
    }
  }

  function refreshElapsed() {
    if (!state.expanded) {
      return;
    }
    var items = islandItems(state.snapshot);
    var rows = card.querySelectorAll('.row');
    for (var i = 0; i < items.length; i += 1) {
      if (!isActive(items[i])) {
        continue;
      }
      for (var j = 0; j < rows.length; j += 1) {
        if (rows[j].getAttribute('data-id') !== items[i].id) {
          continue;
        }
        var time = rows[j].querySelector('.row-time');
        if (time) {
          var label = formatElapsed(elapsedFor(items[i]));
          if (time.textContent !== label) {
            time.textContent = label;
          }
        }
        break;
      }
    }
  }

  /* ---------------- State from Rust ---------------- */

  function applyState(payload) {
    if (!isObject(payload)) {
      return;
    }
    var snapshot = isObject(payload.snapshot) ? payload.snapshot : null;
    if (snapshot && !Array.isArray(snapshot.items)) {
      snapshot = null;
    }

    var nextItems = islandItems(snapshot);
    var freshDone = detectNewCompletions(nextItems);

    applyMetrics(payload);

    if (payload.theme === 'light' || payload.theme === 'dark') {
      state.theme = payload.theme;
    }
    var edgeChangedDuringDrag = false;
    if (
      payload.dockEdge === 'left' ||
      payload.dockEdge === 'right' ||
      payload.dockEdge === 'top' ||
      payload.dockEdge === 'bottom'
    ) {
      // A drag whose settled dock edge changed has completed. State pushes
      // during the gesture (expanded collapse, snapshots) must not cancel a
      // pending pointer press or native drag.
      if (dragging && dragStarted && dragStartEdge !== null && payload.dockEdge !== dragStartEdge) {
        edgeChangedDuringDrag = true;
      }
      state.dockEdge = payload.dockEdge;
    }

    var hasPosition = hasOwn(payload, 'position');
    var nextPosition = hasPosition ? safePosition(payload.position) : state.position;
    var positionChangedDuringDrag =
      dragging &&
      dragStarted &&
      dragStartPosition !== null &&
      hasPosition &&
      positionKey(nextPosition) !== dragStartPosition;
    if (edgeChangedDuringDrag || positionChangedDuringDrag) {
      var notifyEnd = dragStarted;
      /* Native settle can arrive before WebView pointerup; preserve and
         refresh the click-suppression window for the trailing click. */
      clearDragState(notifyEnd);
      if (notifyEnd) {
        send({ type: 'drag_end' });
      }
    }
    state.position = nextPosition;

    state.cardSide = validCardSide(payload.cardSide)
      ? payload.cardSide
      : defaultCardSide(state.dockEdge);
    state.expanded = payload.expanded === true;
    state.monitorBot = payload.monitorBot !== false;
    state.visible = payload.visible === true;
    state.language = normalizeLanguage(payload.language !== undefined ? payload.language : payload.locale);
    applyLanguageMeta();
    if (typeof payload.receivedAtLocal === 'number' && isFinite(payload.receivedAtLocal)) {
      state.receivedAtLocal = payload.receivedAtLocal;
    }
    state.snapshot = snapshot;
    clampCapsuleOffset(nextItems.length);

    var map = Object.create(null);
    for (var i = 0; i < nextItems.length; i += 1) {
      map[nextItems[i].id] = { state: nextItems[i].state, unread: nextItems[i].unread === true };
    }
    seenItems = map;

    render();

    if (freshDone.length > 0 && state.visible) {
      showToast();
    }
  }

  /* ---------------- Click expand / keyboard / drag / heartbeat ---------------- */

  /* Issue #47: hover never expands the card (CSS-only highlight). A plain left
     click on the island surface toggles the card; drags suppress the click. */
  function toggleIslandExpanded(event) {
    if (dragging || !state.visible) {
      return;
    }
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    send({ type: 'hover', hovered: !state.expanded, manual: true });
  }

  function collapseIfExpanded(event) {
    if (!state.visible || !state.expanded || dragging) {
      return;
    }
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    send({ type: 'hover', hovered: false, manual: true });
  }

  function containsNode(parent, node) {
    if (!parent || !node) {
      return false;
    }
    if (parent === node) {
      return true;
    }
    if (typeof parent.contains === 'function') {
      return parent.contains(node);
    }
    return false;
  }

  function onDocumentPointerDown(event) {
    if (!state.expanded || dragging) {
      return;
    }
    var target = event && event.target;
    if (containsNode(card, target) || containsNode(capsule, target)) {
      return;
    }
    collapseIfExpanded(event);
  }

  function consumeSuppressedClick(event) {
    if (!suppressNextClick) {
      return false;
    }
    if (Date.now() > suppressNextClickUntil) {
      suppressNextClick = false;
      return false;
    }
    if (event && event.detail === 0) {
      /* Keyboard / assistive activation never comes from a drag release;
         let it through and end the stale suppression window. */
      suppressNextClick = false;
      suppressNextClickUntil = 0;
      return false;
    }
    suppressNextClick = false;
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    if (event && typeof event.stopPropagation === 'function') {
      event.stopPropagation();
    }
    return true;
  }

  function clearDragState(keepClickSuppression) {
    if (keepClickSuppression === true) {
      /* Start the one-shot click-suppression window at release time, not at
         drag threshold crossing: a long drag must still swallow the click
         browsers dispatch immediately after pointerup. */
      suppressNextClick = true;
      suppressNextClickUntil = Date.now() + SUPPRESS_CLICK_WINDOW_MS;
    } else {
      suppressNextClick = false;
      suppressNextClickUntil = 0;
    }
    if (capturedPointerId !== null && typeof capsule.releasePointerCapture === 'function') {
      try {
        capsule.releasePointerCapture(capturedPointerId);
      } catch (err) {
        void err;
      }
    }
    capturedPointerId = null;
    if (pointerPressSent) {
      pointerPressSent = false;
      send({ type: 'pointer_press', pressed: false });
    }
    dragging = false;
    dragStarted = false;
    dragPointerId = null;
    dragStartEdge = null;
    dragStartPosition = null;
  }

  function beginDrag(event) {
    if (event.button !== 0) {
      return;
    }
    if (dragging || event.isPrimary === false) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    suppressNextClick = false;
    suppressNextClickUntil = 0;
    dragging = true;
    dragStarted = false;
    dragPointerId = event.pointerId !== undefined ? event.pointerId : null;
    dragStartX = event.clientX || 0;
    dragStartY = event.clientY || 0;
    dragStartEdge = state.dockEdge;
    dragStartPosition = positionKey(state.position);
    pointerPressSent = true;
    send({ type: 'pointer_press', pressed: true });
  }

  function continueDrag(event) {
    if (!dragging || dragStarted) {
      return;
    }
    if (dragPointerId !== null && event.pointerId !== dragPointerId) {
      return;
    }
    var dx = (event.clientX || 0) - dragStartX;
    var dy = (event.clientY || 0) - dragStartY;
    if (dx * dx + dy * dy >= DRAG_START_THRESHOLD_PX * DRAG_START_THRESHOLD_PX) {
      // Refresh the baseline at the moment the press becomes a real drag so
      // state pushes during a slow pending press cannot mask a settle.
      dragStartEdge = state.dockEdge;
      dragStartPosition = positionKey(state.position);
      dragStarted = true;
      suppressNextClick = true;
      suppressNextClickUntil = Date.now() + SUPPRESS_CLICK_WINDOW_MS;
      if (dragPointerId !== null && typeof capsule.setPointerCapture === 'function') {
        try {
          capsule.setPointerCapture(dragPointerId);
          capturedPointerId = dragPointerId;
        } catch (err) {
          void err;
        }
      }
      // Collapse the expanded card only once the press becomes a real drag,
      // immediately before asking the native side to start tracking.
      send({ type: 'hover', hovered: false });
      send({ type: 'drag_start' });
    }
  }

  function endDrag(event, keepClickSuppression) {
    if (!dragging) {
      if (keepClickSuppression === true) {
        /* A native settle may have ended the drag before WebView pointerup;
           refresh the pending click-suppression window at release time. */
        if (suppressNextClick) {
          suppressNextClickUntil = Date.now() + SUPPRESS_CLICK_WINDOW_MS;
        }
      } else {
        /* Late pointercancel after a settle cleanup never precedes a click. */
        suppressNextClick = false;
        suppressNextClickUntil = 0;
      }
      return;
    }
    if (
      event &&
      dragPointerId !== null &&
      event.pointerId !== undefined &&
      event.pointerId !== dragPointerId
    ) {
      return;
    }
    var notifyEnd = dragStarted;
    clearDragState(keepClickSuppression === true && notifyEnd);
    if (notifyEnd) {
      send({ type: 'drag_end' });
    }
  }

  function bindEvents() {
    // Capsule click toggles expansion; slot/overflow buttons stop propagation
    // and keep their jump/overflow behaviour. Hover only highlights via CSS.
    capsule.addEventListener('click', function (event) {
      if (consumeSuppressedClick(event)) {
        return;
      }
      toggleIslandExpanded(event);
    });
    capsule.addEventListener('keydown', function (event) {
      if (event && event.target && event.target !== capsule) {
        /* Focused slot/overflow buttons keep their native click activation. */
        return;
      }
      var key = event && event.key;
      if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        toggleIslandExpanded(event);
      } else if (key === 'Escape' || key === 'Esc') {
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        collapseIfExpanded(event);
      }
    });
    if (toggleButton) {
      toggleButton.addEventListener('click', function (event) {
        if (consumeSuppressedClick(event)) {
          return;
        }
        toggleIslandExpanded(event);
      });
    }
    document.documentElement.addEventListener('keydown', function (event) {
      if (event && (event.key === 'Escape' || event.key === 'Esc')) {
        collapseIfExpanded(event);
      }
    });
    document.documentElement.addEventListener('pointerdown', onDocumentPointerDown);
    capsule.setAttribute('tabindex', '0');
    capsule.tabIndex = 0;

    // Any press inside the capsule (background, drag grip, or a slot) can
    // become a drag; releases below the 4px threshold still act as clicks.
    capsule.addEventListener('pointerdown', beginDrag);
    capsule.addEventListener('wheel', function (event) {
      if (dragging) {
        return;
      }
      var handled = scrollCapsule(event.deltaY, event.deltaX);
      if (handled && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    });

    window.addEventListener('pointermove', continueDrag);
    window.addEventListener('pointerup', function (event) {
      /* A click can follow pointerup; keep suppression for it only. */
      endDrag(event, true);
    });
    window.addEventListener('pointercancel', function (event) {
      /* No click follows pointercancel; never leave a stale suppression. */
      endDrag(event, false);
    });
    window.addEventListener('blur', function () {
      /* Drag can end outside the window; make sure drag state is clean. */
      var wasDragging = dragging;
      var notifyEnd = dragStarted;
      clearDragState();
      if (notifyEnd) {
        send({ type: 'drag_end' });
      }
      if (!wasDragging && state.expanded && state.visible) {
        /* Losing window focus (e.g. clicking another app on Windows) closes
           the expanded card instead of leaving it topmost. */
        send({ type: 'hover', hovered: false });
      }
    });
  }

  function startTimers() {
    setInterval(function () {
      send({ type: 'heartbeat', ts: Date.now() });
    }, HEARTBEAT_INTERVAL_MS);
    elapsedTimer = setInterval(refreshElapsed, 1000);
  }

  window.__agentIsland = {
    applyState: applyState,
    setAvatar: setAvatar,
    setPhase: setPhase,
    setSlots: setSlots,
    messages: MESSAGES,
    t: t
  };

  function setPhase(phaseName) {
    if (typeof phaseName !== 'string' || !phaseName) {
      return;
    }
    document.documentElement.setAttribute('data-native-phase', '1');
    shell.setAttribute('data-phase', phaseName);
  }

  function setSlots(leftCss, topCss, cardLeftCss, cardTopCss, capsuleWCss, capsuleHCss, toastLeftCss, toastTopCss) {
    if (
      typeof leftCss !== 'string' ||
      typeof topCss !== 'string' ||
      typeof cardLeftCss !== 'string' ||
      typeof cardTopCss !== 'string'
    ) {
      return;
    }
    setCssVar('--capsule-left', leftCss);
    setCssVar('--capsule-top', topCss);
    setCssVar('--card-left', cardLeftCss);
    setCssVar('--card-top', cardTopCss);
    if (typeof capsuleWCss === 'string') {
      setCssVar('--capsule-w', capsuleWCss);
    }
    if (typeof capsuleHCss === 'string') {
      setCssVar('--capsule-h', capsuleHCss);
    }
    if (typeof toastLeftCss === 'string') {
      setCssVar('--toast-left', toastLeftCss);
    }
    if (typeof toastTopCss === 'string') {
      setCssVar('--toast-top', toastTopCss);
    }
  }

  function reportReducedMotion() {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    var query = window.matchMedia('(prefers-reduced-motion: reduce)');
    send({ type: 'reduced_motion', reduced: !!query.matches });
    var onChange = function (event) {
      var reduced = event && typeof event.matches === 'boolean' ? event.matches : query.matches;
      send({ type: 'reduced_motion', reduced: !!reduced });
    };
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
    } else if (typeof query.addListener === 'function') {
      query.addListener(onChange);
    }
  }

  applyLanguageMeta();
  bindEvents();
  startTimers();
  reportReducedMotion();
  send({ type: 'ready' });

  /* Keep the unused helper referenced for older webviews without String.length quirks. */
  void jsLength;
})();
