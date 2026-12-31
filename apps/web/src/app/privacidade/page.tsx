import type { Metadata } from "next";
import { LegalPage } from "@/components/ui/legal-page";
import { INTL_LOCALE, translate } from "@/i18n";
import { getServerLocale } from "@/i18n/server";
import { contactEmail } from "@/lib/site";

const H2 = "pt-2 text-xl font-semibold tracking-tight";
const LIST = "list-disc space-y-1 pl-5 text-mute";
const NOTE = "rounded-lg border border-line bg-aqua-soft px-3 py-2 text-mist";
// Same date as TERMS_VERSION in apps/api/src/app/domain/privacy.py.
const UPDATED = new Date("2027-01-01T12:00:00");
const CNPD = "https://www.cnpd.pt";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  return { title: translate(locale, "Privacidade"), robots: { index: false, follow: false } };
}

export default async function PrivacyPage() {
  const locale = await getServerLocale();
  const contact = contactEmail();
  const updated = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "long" }).format(UPDATED);
  const mail = contact ? <a href={`mailto:${contact}`}>{contact}</a> : "/seguranca";

  if (locale === "en") {
    return (
      <LegalPage contact={contact} title="Privacy policy" updated={updated}>
        <p className={NOTE}>Draft: this text must be reviewed by a lawyer before it is final. The Portuguese version prevails.</p>
        <p>
          This policy explains which personal data Aquastats processes, why, on what legal basis, for how long and
          how to exercise your rights. Version 2027-01-01.
        </p>

        <h2 className={H2}>Who is responsible</h2>
        <p className="text-mute">
          The controller for the accounts and for the data each user enters is Tomás Sousa, author of Aquastats.
          Contact: {mail}. For the data a club records about its athletes (workouts, times, results, attendance), the
          club is the controller and Aquastats processes it on the club’s behalf, under a data processing agreement.
        </p>

        <h2 className={H2}>What we process</h2>
        <ul className={LIST}>
          <li>Account: name, email, sign-in method (Google or password, stored only as an Argon2id hash), role and team.</li>
          <li>Date of birth, to know whether a parent’s or guardian’s consent is needed, and that person’s email.</li>
          <li>Training: workouts, times, splits, strokes, attendance, races, results, personal bests and goals.</li>
          <li>
            Health and wellbeing (special category data): sleep, recovery and heart rate, entered
            by the athlete or imported from a watch (file or Polar).
          </li>
          <li>Accepted terms (version and date), sign-in records, IP address and security logs.</li>
          <li>Coach account requests: name, contact, team and message.</li>
        </ul>

        <h2 className={H2}>Purposes and legal bases</h2>
        <ul className={LIST}>
          <li>Providing the app (account, team, training, results): performance of the contract — the terms (GDPR art. 6(1)(b)).</li>
          <li>
            Health and wellbeing data: explicit consent (art. 9(2)(a)), separate from the terms, which you can withdraw at any
            time — given by you from 13, by a parent or guardian below that. With no known birth date, we store none of it.
          </li>
          <li>Security, abuse prevention and keeping logs: legitimate interest in protecting the service and its users (art. 6(1)(f)).</li>
          <li>Account emails (confirmation, password reset, inactivity warning): performance of the contract.</li>
          <li>
            Improving every team’s predictions with one model that learns from all of them: legitimate interest (art.
            6(1)(f)), which you can object to; for sleep, gym and recovery, your explicit consent (art. 9(2)(a)), given
            separately. See the section below.
          </li>
          <li>
            Time predictions and training indicators are estimates to help the coach; they produce no decision with legal
            or similarly significant effects (art. 22).
          </li>
        </ul>

        <h2 className={H2}>A model that learns from every team</h2>
        <p className="text-mute">
          Aquastats trains one prediction model with the data of all teams, so that everyone, including small teams and
          those who have just joined, gets better predictions. For this purpose Aquastats is the controller. Every night,
          without names, it uses:
        </p>
        <ul className={LIST}>
          <li>
            <strong>Times and training:</strong> times, the structure of the sets, training load, the season plan, age in
            whole years and sex. The basis is our legitimate interest in good predictions for every team. You can object at
            any time, without giving a reason, in Settings, under “Your data”: your data stops counting from the following
            night and your own predictions stay. For an athlete without an account, the athlete, their guardian or the club
            can write to {mail}.
          </li>
          <li>
            <strong>Sleep, gym and recovery:</strong> only from those who allowed it separately, at sign-up or in Settings;
            under 13, the parent or guardian decides. It is optional and changes nothing else in the app. Once you withdraw,
            they stay out from the following night. For now, when more than one team trains the model, nobody’s go in.
          </li>
        </ul>
        <p className="text-mute">
          No team sees or receives another team’s data. Devices only receive the rules the model has learned, none of which
          stands for fewer than 3 athletes, and a calibration factor computed from the team’s own data. When data is
          deleted, it stops being used for training.
        </p>

        <h2 className={H2}>Children under 13</h2>
        <p className="text-mute">
          In Portugal, consent for online services is valid from 13 (Lei 58/2019, art. 16). For an athlete under 13 we
          ask for the date of birth and the email of someone with parental responsibility, and send them a link to consent.
          Until they consent, the account works but stores no sleep, recovery or heart rate. They can withdraw
          consent at any time with the link in the confirmation email; when they do, we delete that data. The club that
          invites minors confirms it has the authorisation needed for the remaining training data.
        </p>

        <h2 className={H2}>Who sees the data</h2>
        <p className="text-mute">
          The coaches of your team see the team’s data, including athletes’ wellbeing and heart rate. An athlete sees
          only their own data. We do not sell data or use it for advertising. Processors:
        </p>
        <ul className={LIST}>
          <li>Neon (database, EU — Frankfurt).</li>
          <li>Cloudflare (website hosting, bot protection with Turnstile, reading PDF files with Workers AI).</li>
          <li>Vercel (API servers in the EU — Frankfurt, logs, temporary storage of uploads above 4 MB).</li>
          <li>Google (Google sign-in, reading meet regulations with Gemini).</li>
          <li>Resend (sending emails).</li>
          <li>Polar (only if the athlete connects their Polar account, to import heart rate).</li>
        </ul>
        <p className="text-mute">
          Some of these companies are based in the United States. Transfers then rely on the EU–US Data Privacy
          Framework or on standard contractual clauses.
        </p>

        <h2 className={H2}>How long we keep it</h2>
        <ul className={LIST}>
          <li>While the account is in use. An account inactive for 3 years is deleted, with an email warning 30 days before.</li>
          <li>When you delete the account, all your data is deleted at once, with no anonymised copies.</li>
          <li>Health and wellbeing data of a child under 13: until consent is withdrawn.</li>
          <li>Single-use links: 30 minutes (password), 24 hours (email confirmation), 7 days (consent request).</li>
          <li>Server logs, expired tokens, and the IP address and browser kept in the activity log: up to 30 days. Database recovery history: up to 7 days.</li>
          <li>Athletes without an account created by the club: deleted after 3 years without activity, warning the coach 30 days before.</li>
          <li>Coach account requests: until they are decided.</li>
        </ul>

        <h2 className={H2}>Your rights</h2>
        <p className="text-mute">
          You can access, correct, delete, restrict, object to and port your data, and withdraw consent. In Settings you
          can export everything as JSON and delete the account yourself; for anything else write to {mail}. We reply
          within one month. You can also complain to the Portuguese data protection authority, the CNPD (
          <a href={CNPD}>www.cnpd.pt</a>).
        </p>

        <h2 className={H2}>Cookies</h2>
        <p className="text-mute">
          Only what the app needs: HttpOnly session cookies, a cookie with the chosen language and, during an invite or
          a Google or Polar sign-in, short-lived cookies for that step. No advertising or analytics cookies.
        </p>

        <h2 className={H2}>Security</h2>
        <p className="text-mute">
          Encryption in transit, row-level isolation of access between teams in the database (each team only reaches its
          own data; the shared model above uses the data without exposing it to other teams), passwords as Argon2id hashes and
          watch tokens encrypted at rest. Details at /seguranca.
        </p>

        <h2 className={H2}>Changes</h2>
        <p className="text-mute">
          When this policy changes in a way that matters, the date and version above change and we let you know in the app
          or by email.
        </p>
      </LegalPage>
    );
  }

  return (
    <LegalPage contact={contact} title="Política de privacidade" updated={updated}>
      <p className={NOTE}>Rascunho: este texto deve ser revisto por um jurista antes de ser considerado final.</p>
      <p>
        Esta política explica que dados pessoais a Aquastats trata, para quê, com que fundamento, durante quanto tempo e
        como exerces os teus direitos. Versão 2027-01-01.
      </p>

      <h2 className={H2}>Quem é o responsável</h2>
      <p className="text-mute">
        O responsável pelo tratamento das contas e dos dados que cada utilizador introduz é Tomás Sousa, autor da
        Aquastats. Contacto: {mail}. Nos dados que um clube regista sobre os seus atletas (treinos, tempos, resultados,
        presenças), o responsável é o clube e a Aquastats trata-os por conta dele, ao abrigo de um acordo de tratamento de
        dados.
      </p>

      <h2 className={H2}>Que dados tratamos</h2>
      <ul className={LIST}>
        <li>Conta: nome, email, método de entrada (Google ou palavra-passe, guardada só como hash Argon2id), papel e equipa.</li>
        <li>Data de nascimento, para saber se é precisa a autorização de um responsável parental, e o email dessa pessoa.</li>
        <li>Treino: treinos, tempos, parciais, estilos, presenças, provas, resultados, recordes pessoais e objetivos.</li>
        <li>
          Saúde e bem-estar (categoria especial): sono, recuperação e frequência cardíaca,
          introduzidos pelo atleta ou importados de um relógio (ficheiro ou Polar).
        </li>
        <li>Aceitação dos termos (versão e data), registos de entrada, endereço IP e registos de segurança.</li>
        <li>Pedidos de conta de treinador: nome, contacto, equipa e mensagem.</li>
      </ul>

      <h2 className={H2}>Finalidades e fundamentos</h2>
      <ul className={LIST}>
        <li>Prestar o serviço (conta, equipa, treino, resultados): execução do contrato — os termos (RGPD, art. 6.º, n.º 1, al. b).</li>
        <li>
          Dados de saúde e bem-estar: consentimento explícito (art. 9.º, n.º 2, al. a), separado dos termos e que podes retirar
          a qualquer momento — dado por ti a partir dos 13 anos, pelo responsável parental abaixo disso. Sem data de nascimento
          conhecida, não guardamos estes dados.
        </li>
        <li>Segurança, prevenção de abusos e registos: interesse legítimo em proteger o serviço e quem o usa (art. 6.º, n.º 1, al. f).</li>
        <li>Emails da conta (confirmação, repor palavra-passe, aviso de inatividade): execução do contrato.</li>
        <li>
          Melhorar as previsões de todas as equipas com um só modelo, que aprende com todas: interesse legítimo (art. 6.º,
          n.º 1, al. f), a que te podes opor; para o sono, o ginásio e a recuperação, o teu consentimento explícito (art.
          9.º, n.º 2, al. a), dado à parte. Ver a secção abaixo.
        </li>
        <li>
          As previsões de tempos e os indicadores de treino são estimativas para ajudar o treinador; não produzem decisões
          com efeitos jurídicos ou semelhantes (art. 22.º).
        </li>
      </ul>

      <h2 className={H2}>Um modelo que aprende com todas as equipas</h2>
      <p className="text-mute">
        A Aquastats treina um só modelo de previsão com os dados de todas as equipas, para que todas tenham melhores
        previsões, incluindo as pequenas e as que acabam de entrar. Para este fim, o responsável pelo tratamento é a
        Aquastats. Todas as noites, sem nomes, entram:
      </p>
      <ul className={LIST}>
        <li>
          <strong>Tempos e treinos:</strong> tempos, estrutura das séries, carga de treino, plano de época, idade em anos
          inteiros e sexo. O fundamento é o interesse legítimo em dar boas previsões a todas as equipas. Podes opor-te a
          qualquer momento, sem dar razões, nas Definições, em «Os teus dados»: deixas de contar a partir da noite seguinte
          e as tuas previsões continuam. Para um atleta sem conta, podem escrever para {mail} o próprio, o responsável
          parental ou o clube.
        </li>
        <li>
          <strong>Sono, ginásio e recuperação:</strong> só de quem o autorizou à parte, no registo ou nas Definições; abaixo
          dos 13 anos, decide o responsável parental. É opcional e não muda mais nada na app. Ao retirar a autorização,
          deixam de entrar a partir da noite seguinte. Por agora, quando há mais do que uma equipa a treinar o modelo, não
          entram os de ninguém.
        </li>
      </ul>
      <p className="text-mute">
        Nenhuma equipa vê nem recebe dados de outra. Aos dispositivos chegam só as regras que o modelo aprendeu, nenhuma com
        menos de 3 atletas, e um fator de calibração calculado com os dados da própria equipa. Os dados apagados deixam de
        ser usados no treino.
      </p>

      <h2 className={H2}>Menores de 13 anos</h2>
      <p className="text-mute">
        Em Portugal, o consentimento para serviços online vale a partir dos 13 anos (Lei 58/2019, art. 16.º). Para um
        atleta com menos de 13 anos pedimos a data de nascimento e o email de quem exerce as responsabilidades parentais, e
        enviamos-lhe um link para autorizar. Até à autorização, a conta funciona, mas não guarda sono, recuperação nem
        frequência cardíaca. O responsável pode retirar a autorização a qualquer momento, no link do email de confirmação;
        nesse caso apagamos esses dados. O clube que convida menores garante ter a autorização necessária para os restantes
        dados de treino.
      </p>

      <h2 className={H2}>Quem vê os dados</h2>
      <p className="text-mute">
        Os treinadores da tua equipa veem os dados da equipa, incluindo o bem-estar e a frequência cardíaca dos atletas. Um
        atleta vê só os seus. Não vendemos dados nem os usamos para publicidade. Subcontratantes:
      </p>
      <ul className={LIST}>
        <li>Neon (base de dados, UE — Frankfurt).</li>
        <li>Cloudflare (alojamento do site, proteção contra robôs com Turnstile, leitura de PDFs com Workers AI).</li>
        <li>Vercel (servidores da API na UE — Frankfurt, registos, armazenamento temporário de envios acima de 4 MB).</li>
        <li>Google (entrada com Google, leitura de regulamentos com Gemini).</li>
        <li>Resend (envio de emails).</li>
        <li>Polar (só se o atleta ligar a conta Polar, para importar a frequência cardíaca).</li>
      </ul>
      <p className="text-mute">
        Algumas destas empresas têm sede nos Estados Unidos. Nesses casos, a transferência apoia-se no Quadro de Privacidade
        de Dados UE-EUA ou em cláusulas contratuais-tipo.
      </p>

      <h2 className={H2}>Durante quanto tempo</h2>
      <ul className={LIST}>
        <li>Enquanto a conta estiver em uso. Uma conta inativa há 3 anos é apagada, com um aviso por email 30 dias antes.</li>
        <li>Quando apagas a conta, todos os teus dados são apagados logo, sem cópias anonimizadas.</li>
        <li>Dados de saúde e bem-estar de um menor de 13 anos: até a autorização ser retirada.</li>
        <li>Links de uso único: 30 minutos (palavra-passe), 24 horas (confirmar email), 7 dias (pedido de autorização).</li>
        <li>
          Registos do servidor, tokens expirados, e o endereço IP e o browser guardados no registo de atividade: até 30 dias.
          Histórico de recuperação da base de dados: até 7 dias.
        </li>
        <li>Atletas sem conta criados pelo clube: apagados após 3 anos sem atividade, com aviso ao treinador 30 dias antes.</li>
        <li>Pedidos de conta de treinador: até serem decididos.</li>
      </ul>

      <h2 className={H2}>Os teus direitos</h2>
      <p className="text-mute">
        Tens direito de acesso, retificação, apagamento, limitação, oposição e portabilidade, e de retirar o consentimento.
        Nas definições podes exportar tudo em JSON e apagar a conta tu mesmo; para o resto, escreve para {mail}.
        Respondemos no prazo de um mês. Podes também apresentar reclamação à Comissão Nacional de Proteção de Dados (CNPD,{" "}
        <a href={CNPD}>www.cnpd.pt</a>).
      </p>

      <h2 className={H2}>Cookies</h2>
      <p className="text-mute">
        Só os necessários: cookies HttpOnly da sessão, um cookie com o idioma escolhido e, durante um convite ou uma entrada
        com Google ou Polar, cookies de curta duração para esse passo. Sem cookies de publicidade nem de análise.
      </p>

      <h2 className={H2}>Segurança</h2>
      <p className="text-mute">
        Cifra em trânsito, isolamento do acesso entre equipas na própria base de dados (cada equipa só chega aos seus
        dados; o modelo comum acima usa os dados sem os expor a outras equipas), palavras-passe em hash Argon2id e tokens de
        relógios cifrados. Detalhes em /seguranca.
      </p>

      <h2 className={H2}>Alterações</h2>
      <p className="text-mute">
        Quando esta política mudar de forma relevante, a data e a versão acima mudam e avisamos na app ou por email.
      </p>
    </LegalPage>
  );
}
