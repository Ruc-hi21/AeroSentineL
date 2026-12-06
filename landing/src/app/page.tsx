import Nav from '@/components/Nav';
import SkyHero from '@/components/SkyHero';
import SmoothScroll from '@/components/SmoothScroll';

import Problem from '@/components/Problem';
import Answers from '@/components/Answers';
import Tagline from '@/components/Tagline';
import HowItWorks from '@/components/HowItWorks';
import ComponentShowcase from '@/components/ComponentShowcase';
import ConsoleShowcase from '@/components/ConsoleShowcase';
import Evaluation from '@/components/Evaluation';
import Faq from '@/components/Faq';
import Footer from '@/components/Footer';
import SkyOutro from '@/components/SkyOutro';

export default function Home() {
  return (
    <>

      <SmoothScroll />
      <Nav />
      <main id="main">
        <SkyHero />

        <Problem />
        <Answers />
        <Tagline />
        <HowItWorks />
        <ComponentShowcase />
        <ConsoleShowcase />
        <Evaluation />
        <Faq />
        <SkyOutro />
      </main>
      <Footer />
    </>
  );
}
