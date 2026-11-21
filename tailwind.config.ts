import type { Config } from "tailwindcss";
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: { 50:"#f1f8f1",100:"#dcefdc",200:"#b9dfba",300:"#8cc98f",400:"#5cae62",500:"#3a9145",600:"#2b7436",700:"#235c2d",800:"#1b4a25",900:"#133a1c",950:"#0b2410" },
        accent: { 400:"#ffa04d",500:"#f97d16",600:"#dd610c" },
      },
      fontFamily: { sans: ["Inter","Segoe UI","Tahoma","system-ui","sans-serif"] },
    },
  },
  plugins: [],
} satisfies Config;
