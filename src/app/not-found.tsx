import type { Metadata } from "next";
import { Anton_SC, Figtree, Homemade_Apple } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import Olho from "@/src/components/Olho/Olho";
import Text from "@/src/components/Text/Text";
import StampBurst from "../components/StampBurst/StampBurst";

const titulo = Anton_SC({ subsets: ["latin"], weight: "400" });
const texto = Figtree({ subsets: ["latin"] });
const manuscrita = Homemade_Apple({ subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: "Página não encontrada | Guará Estúdio",
};

const botao =
  "border px-7 py-2 text-base transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";

export default function NotFound() {
  return (
    <main
      className={`${texto.className} relative isolate flex min-h-[calc(100dvh-var(--header-height,4rem)-var(--footer-height,4rem))] flex-col items-center justify-center overflow-hidden bg-[#FAFADC] px-6 pb-28 pt-8 text-center text-black md:pb-8`}
    >
      <p
        className={`${manuscrita.className} mb-6 -rotate-3 text-xl text-[#7D0103] md:text-2xl`}
      >
        ih, perdemos de vista!
      </p>

      <Olho className="h-auto w-[min(50vw,267px,33vh)]" />

      <h1 className={`${titulo.className} mt-8 leading-none text-[#5C7A85]`}>
        <span className="block text-[clamp(4rem,12vw,6rem)]">404</span>
        <span className="mt-3 block text-[clamp(1.5rem,5vw,2.5rem)]">
          Página não encontrada
        </span>
      </h1>

      <Text className="mt-6 max-w-xl text-lg leading-snug">
        O endereço que você procura não existe ou mudou de lugar.
        <br />
        Volte para o início ;)
      </Text>

      <div className="mt-8 flex flex-wrap justify-center gap-4">
        <Link
          href="/"
          aria-label="Voltar para a página inicial"
          className={`${botao} border-[#5C7A85] text-[#5C7A85] hover:bg-[#5C7A85] hover:text-[#FAFADC]`}
        >
          Voltar
        </Link>
      </div>

      <div
        aria-hidden
        className="pointer-events-none absolute bottom-0 right-0 -z-10 size-[clamp(11rem,40vmin,20rem)] translate-x-[30%] translate-y-[30%]"
      >
        <StampBurst className="h-full w-full" />
      </div>
    </main>
  );
}