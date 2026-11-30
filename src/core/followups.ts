import { FactDto, TranscriptSegmentDto } from "@/types/intake";
import { CompletenessSummary } from "./completeness";
import { FIELD_SPECS, FieldKey } from "./fields";
import { ConflictRecord } from "./merging";

export interface FollowupQuestion {
  id: string;
  fieldKey: FieldKey;
  priorityRank: 1 | 2 | 3 | 4 | 5;
  reasonLabel: string;
  english: string;
  hindi: string;
  telugu: string;
  tamil: string;
  templateLabel: "Reviewed template";
  askedInTranscript: boolean;
}

interface FollowupTemplate {
  english: string;
  hindi: string;
  telugu: string;
  tamil: string;
}

const FOLLOWUP_TEMPLATES: Partial<Record<FieldKey, FollowupTemplate>> = {
  worker_name: {
    english: "Could you share your full name for the intake record?",
    hindi: "कृपया रिकॉर्ड के लिए अपना पूरा नाम बताइए?",
    telugu: "దయచేసి రికార్డు కోసం మీ పూర్తి పేరు చెప్పగలరా?",
    tamil: "பதிவிற்காக உங்கள் முழு பெயரைச் சொல்ல முடியுமா?",
  },
  worker_location: {
    english: "Which area or city do you currently stay or work in?",
    hindi: "आप अभी किस शहर या इलाके में रहते या काम करते हैं?",
    telugu: "మీరు ప్రస్తుతం ఏ ప్రాంతంలో లేదా నగరంలో ఉంటున్నారు?",
    tamil: "நீங்கள் தற்போது எந்த பகுதி அல்லது நகரத்தில் வசிக்கிறீர்கள்?",
  },
  employer_contractor: {
    english: "What is the name of the contractor or employer who hired you?",
    hindi: "आपको काम पर रखने वाले ठेकेदार या मालिक का नाम क्या है?",
    telugu: "మిమ్మల్ని పనికి పెట్టుకున్న మేస్త్రి లేదా యజమాని పేరు ఏమిటి?",
    tamil: "உங்களை வேலைக்கு எடுத்த ஒப்பந்ததாரர் அல்லது முதலாளி பெயர் என்ன?",
  },
  job_type: {
    english: "What kind of work were you doing at this site?",
    hindi: "आप इस जगह पर किस तरह का काम कर रहे थे?",
    telugu: "మీరు అక్కడ ఏ రకమైన పని చేశారు?",
    tamil: "நீங்கள் அந்த இடத்தில் என்ன வேலை செய்தீர்கள்?",
  },
  work_start_date: {
    english: "On what date or month did you start this work?",
    hindi: "आपने यह काम किस तारीख या महीने में शुरू किया था?",
    telugu: "మీరు ఈ పనిని ఏ తేదీన లేదా నెలలో ప్రారంభించారు?",
    tamil: "நீங்கள் இந்த வேலையை எந்த தேதி அல்லது மாதத்தில் தொடங்கினீர்கள்?",
  },
  promised_wage: {
    english: "How much wage was promised to you, and was it daily or monthly?",
    hindi: "आपको कितनी मज़दूरी या वेतन तय किया गया था — रोज़ाना या महीना?",
    telugu: "మీకు ఎంత జీతం మాట్లాడారు — రోజువారీనా లేదా నెలవారీనా?",
    tamil: "உங்களுக்கு எவ்வளவு சம்பளம் பேசப்பட்டது — தினசரியா அல்லது மாதமா?",
  },
  complaint_description: {
    english: "What happened with your wages or work conditions?",
    hindi: "आपकी मज़दूरी या काम से जुड़ी मुख्य शिकायत क्या है?",
    telugu: "మీ జీతం లేదా పని విషయంలో జరిగిన సమస్య ఏమిటో చెప్పగలరా?",
    tamil: "உங்கள் சம்பளம் அல்லது வேலை தொடர்பான பிரச்சனை என்ன?",
  },
  worker_contact: {
    english: "What phone number can our team reach you on?",
    hindi: "हमारी टीम आपसे किस फ़ोन नंबर पर संपर्क कर सकती है?",
    telugu: "మా బృందం మిమ్మల్ని ఏ ఫోన్ నంబర్‌లో సంప్రదించవచ్చు?",
    tamil: "எங்கள் குழு உங்களை எந்த தொலைபேசி எண்ணில் தொடர்பு கொள்ளலாம்?",
  },
  contractor_contact: {
    english: "Do you have the contractor or employer's phone number?",
    hindi: "क्या आपके पास ठेकेदार या मालिक का फ़ोन नंबर है?",
    telugu: "మీ దగ్గర మేస్త్రి లేదా యజమాని ఫోన్ నంబర్ ఉందా?",
    tamil: "ஒப்பந்ததாரர் அல்லது முதலாளியின் தொலைபேசி எண் உங்களிடம் உள்ளதா?",
  },
  workplace: {
    english: "What is the exact name or address of the worksite?",
    hindi: "काम की जगह का सही नाम या पता क्या है?",
    telugu: "మీరు పని చేసిన సైట్ పేరు లేదా చిరునామా ఏమిటి?",
    tamil: "நீங்கள் வேலை செய்த இடத்தின் சரியான பெயர் அல்லது முகவரி என்ன?",
  },
  work_end_date: {
    english: "When did you stop working at this job?",
    hindi: "आपने यहाँ काम करना कब बंद किया?",
    telugu: "మీరు ఈ పనిని ఎప్పుడు ఆపేశారు?",
    tamil: "நீங்கள் இந்த வேலையை எப்போது நிறுத்தினீர்கள்?",
  },
  wage_frequency: {
    english: "Were wages supposed to be paid daily, weekly, or monthly?",
    hindi: "वेतन रोज़, हफ़्ते या महीने के हिसाब से मिलना था?",
    telugu: "జీతం రోజువారీగా, వారానికి లేదా నెలకు ఇస్తామని చెప్పారా?",
    tamil: "சம்பளம் தினமும், வாரம் அல்லது மாதம் தோறும் தரப்பட வேண்டியதா?",
  },
  amount_received: {
    english: "How much total money have you already received so far?",
    hindi: "अब तक आपको कुल कितने पैसे मिल चुके हैं?",
    telugu: "ఇప్పటివరకు మీకు మొత్తం ఎంత డబ్బు అందింది?",
    tamil: "இதுவரை உங்களுக்கு மொத்தம் எவ்வளவு பணம் கிடைத்துள்ளது?",
  },
  amount_owed: {
    english: "How much unpaid wage is still owed to you?",
    hindi: "आपकी कुल कितनी मज़दूरी अभी बकाया है?",
    telugu: "మీకు ఇంకా ఎంత బకాయి రావాల్సి ఉంది?",
    tamil: "உங்களுக்கு இன்னும் எவ்வளவு சம்பளம் நிலுவையில் உள்ளது?",
  },
  last_payment_date: {
    english: "When did you receive your last payment?",
    hindi: "आपको आख़िरी बार पैसा किस तारीख को मिला था?",
    telugu: "మీకు చివరిసారిగా జీతం ఎప్పుడు ఇచ్చారు?",
    tamil: "உங்களுக்கு கடைசியாக சம்பளம் எப்போது கிடைத்தது?",
  },
  evidence_available: {
    english: "Do you have any messages, UPI receipts, or attendance records?",
    hindi: "क्या आपके पास कोई मैसेज, UPI रसीद या हाज़िरी का सबूत है?",
    telugu: "మీ దగ్గర మెసేజ్‌లు, UPI రసీదులు లేదా హాజరు ఆధారాలు ఉన్నాయా?",
    tamil: "உங்களிடம் மெசேஜ், UPI ரசீது அல்லது வருகை ஆதாரம் உள்ளதா?",
  },
  requested_assistance: {
    english: "What kind of help would you like from the helpline?",
    hindi: "आप हेल्पलाइन से किस तरह की मदद चाहते हैं?",
    telugu: "హెల్ప్‌లైన్ నుండి మీరు ఎలాంటి సహాయం కోరుతున్నారు?",
    tamil: "உதவி மையத்திடம் இருந்து நீங்கள் என்ன உதவி எதிர்பார்க்கிறீர்கள்?",
  },
};

function getTemplateForField(fieldKey: FieldKey, label: string): FollowupTemplate {
  return (
    FOLLOWUP_TEMPLATES[fieldKey] ?? {
      english: `Could you clarify or confirm "${label}"?`,
      hindi: `कृपया "${label}" के बारे में जानकारी दें?`,
      telugu: `దయచేసి "${label}" వివరాలను నిర్ధారించగలరా?`,
      tamil: `தயவுசெய்து "${label}" பற்றிய தகவலை உறுதிப்படுத்த முடியுமா?`,
    }
  );
}

export function inferTargetFieldKeyFromQuestion(text: string): FieldKey | null {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) return null;

  for (const [key, tpl] of Object.entries(FOLLOWUP_TEMPLATES) as Array<
    [FieldKey, FollowupTemplate | undefined]
  >) {
    if (!tpl) continue;
    const phrases = [tpl.english, tpl.hindi, tpl.telugu, tpl.tamil];
    for (const phrase of phrases) {
      const p = phrase.trim().toLowerCase().replace(/\s+/g, " ");
      if (
        p &&
        normalized.length >= 8 &&
        (normalized === p || normalized.includes(p) || p.includes(normalized))
      ) {
        return key;
      }
    }
  }

  for (const spec of FIELD_SPECS) {
    const clarify = `could you clarify ${spec.label.toLowerCase()}?`;
    if (normalized.includes(clarify)) {
      return spec.key;
    }
  }

  if (
    /(contractor|employer|mesthri|thekedar|owner|supervisor|malik|boss).*(phone|number|mobile|contact|call)|(?:phone|number|mobile|contact).*(contractor|employer|mesthri|thekedar|owner)/i.test(
      normalized
    )
  ) {
    return "contractor_contact";
  }
  if (
    /(phone|mobile|contact|number|reach you|call back|call you|फ़ोन|फोन|நம்பர்|ఫోన్)/i.test(
      normalized
    )
  ) {
    return "worker_contact";
  }
  if (
    /(full name|your name|what is your name|naam kya|పేరు|பெயர்)/i.test(
      normalized
    )
  ) {
    return "worker_name";
  }
  if (
    /(which area|which city|where do you stay|where do you live|location|शहर|నగర|நகர)/i.test(
      normalized
    )
  ) {
    return "worker_location";
  }
  if (
    /(name of.*contractor|who hired|employer name|contractor name|ठेकेदार.*नाम|మేస్త్రి.*పేరు|ஒப்பந்ததாரர்.*பெயர்)/i.test(
      normalized
    )
  ) {
    return "employer_contractor";
  }
  if (
    /(kind of work|what work|type of work|job type|किस तरह का काम|ఏ రకమైన పని|எந்த வகையான வேலை)/i.test(
      normalized
    )
  ) {
    return "job_type";
  }
  if (
    /(when did you start|start working|work start|शुरू किया|ప్రారంభించారు|தொடங்கினீர்கள்)/i.test(
      normalized
    )
  ) {
    return "work_start_date";
  }
  if (
    /(stop working|last day at this work|work end|काम करना बंद|పని చేయడం ఆపారు|வேலை செய்வதை நிறுத்தினீர்கள்)/i.test(
      normalized
    )
  ) {
    return "work_end_date";
  }
  if (
    /(promised|agreed wage|salary|wage.*pay|तय हुआ|మాట ఇచ్చారు|சம்பளம் தருவதாக)/i.test(
      normalized
    )
  ) {
    return "promised_wage";
  }
  if (
    /(paid daily|weekly|monthly|per day|how often|रोज़|నెలవారీ|மாதாந்திர)/i.test(
      normalized
    )
  ) {
    return "wage_frequency";
  }
  if (
    /(already received|have you been paid|how much.*paid|कितना पैसा मिला|ఎంత డబ్బు వచ్చింది|எவ்வளவு பணம் கிடைத்தது)/i.test(
      normalized
    )
  ) {
    return "amount_received";
  }
  if (/(still owed|pending|remaining|due|बाकी|బాకీ|நிலுவையில்)/i.test(normalized)) {
    return "amount_owed";
  }
  if (
    /(last payment|when were you last paid|आखिरी बार|చివరిసారిగా|கடைசியாக எப்போது)/i.test(
      normalized
    )
  ) {
    return "last_payment_date";
  }
  if (
    /(exact workplace|factory or worksite|worksite address|किस फैक्ट्री|ఏ ఫ్యాక్టరీ|எந்த தொழிற்சாலை)/i.test(
      normalized
    )
  ) {
    return "workplace";
  }
  if (
    /(main issue|problem you faced|complaint|what happened|सही विवरण|సమస్య|பிரச்சனை)/i.test(
      normalized
    )
  ) {
    return "complaint_description";
  }
  if (
    /(messages|receipts|attendance|proof|evidence|सबूत|ఆధారాలు|ஆதாரங்கள்)/i.test(
      normalized
    )
  ) {
    return "evidence_available";
  }
  if (
    /(what kind of assistance|what help|requested assistance|किस तरह की मदद|ఎలాంటి సహాయం|எந்த வகையான உதவி)/i.test(
      normalized
    )
  ) {
    return "requested_assistance";
  }
  if (/(witness|coworker|co-worker|anyone else see)/i.test(normalized)) {
    return "witnesses";
  }

  return null;
}

/**
 * Generates up to `maxQuestions` prioritized follow-up questions in strict order:
 * 1. Required conflicts
 * 2. Missing required fields
 * 3. Unclear / needs-confirmation required fields
 * 4. Important conflicts
 * 5. Missing / unclear important fields (boosting contextually linked fields)
 * Within the same priority tier, unasked questions surface ahead of prompts already logged by the caseworker.
 */
export function generatePrioritizedFollowups(
  completeness: CompletenessSummary,
  conflicts: ReadonlyArray<ConflictRecord>,
  maxQuestions = 3,
  segments: ReadonlyArray<TranscriptSegmentDto> = [],
  facts: ReadonlyArray<FactDto> = []
): FollowupQuestion[] {
  const askedFields = new Set<FieldKey>();
  for (const seg of segments) {
    if (seg.speaker !== "caseworker") continue;
    const inferred = inferTargetFieldKeyFromQuestion(seg.text);
    if (inferred) {
      askedFields.add(inferred);
    }
  }

  const activeFieldKeys = new Set(
    facts.filter((f) => f.active).map((f) => f.fieldKey as FieldKey)
  );
  const contextBoostFields = new Set<FieldKey>();
  if (activeFieldKeys.has("promised_wage")) {
    contextBoostFields.add("wage_frequency");
    contextBoostFields.add("amount_received");
    contextBoostFields.add("amount_owed");
  }
  if (activeFieldKeys.has("employer_contractor")) {
    contextBoostFields.add("contractor_contact");
  }
  if (activeFieldKeys.has("complaint_description")) {
    contextBoostFields.add("evidence_available");
    contextBoostFields.add("requested_assistance");
  }

  const candidates: Array<
    FollowupQuestion & { orderIdx: number; contextBoost: boolean }
  > = [];
  const seenFields = new Set<FieldKey>();
  let orderCounter = 0;

  const unresolvedConflicts = conflicts.filter((c) => !c.resolved);

  const pushQuestion = (
    fieldKey: FieldKey,
    label: string,
    priorityRank: 1 | 2 | 3 | 4 | 5,
    reasonLabel: string
  ) => {
    if (seenFields.has(fieldKey)) return;
    seenFields.add(fieldKey);
    const tpl = getTemplateForField(fieldKey, label);
    candidates.push({
      id: `fq-${priorityRank}-${fieldKey}`,
      fieldKey,
      priorityRank,
      reasonLabel,
      ...tpl,
      templateLabel: "Reviewed template",
      askedInTranscript: askedFields.has(fieldKey),
      orderIdx: orderCounter++,
      contextBoost: priorityRank === 5 && contextBoostFields.has(fieldKey),
    });
  };

  // 1. Required conflicts
  for (const conflict of unresolvedConflicts) {
    if (conflict.tier === "required") {
      pushQuestion(
        conflict.fieldKey,
        conflict.fieldLabel,
        1,
        `Required conflict: ${conflict.fieldLabel}`
      );
    }
  }

  // 2. Missing required fields
  for (const spec of FIELD_SPECS) {
    if (
      spec.tier === "required" &&
      completeness.fieldStatuses[spec.key] === "Missing"
    ) {
      pushQuestion(spec.key, spec.label, 2, `Missing required: ${spec.label}`);
    }
  }

  // 3. Unclear required fields (Unclear or Needs confirmation)
  for (const spec of FIELD_SPECS) {
    const status = completeness.fieldStatuses[spec.key];
    if (
      spec.tier === "required" &&
      (status === "Unclear" || status === "Needs confirmation")
    ) {
      pushQuestion(
        spec.key,
        spec.label,
        3,
        `Unclear required: ${spec.label}`
      );
    }
  }

  // 4. Important conflicts
  for (const conflict of unresolvedConflicts) {
    if (conflict.tier === "important") {
      pushQuestion(
        conflict.fieldKey,
        conflict.fieldLabel,
        4,
        `Important conflict: ${conflict.fieldLabel}`
      );
    }
  }

  // 5. Missing or unclear important fields
  for (const spec of FIELD_SPECS) {
    const status = completeness.fieldStatuses[spec.key];
    if (spec.tier === "important" && status === "Missing") {
      pushQuestion(
        spec.key,
        spec.label,
        5,
        `Missing important: ${spec.label}`
      );
    } else if (
      spec.tier === "important" &&
      (status === "Unclear" || status === "Needs confirmation")
    ) {
      pushQuestion(
        spec.key,
        spec.label,
        5,
        `Unclear important: ${spec.label}`
      );
    }
  }

  candidates.sort((a, b) => {
    if (a.priorityRank !== b.priorityRank) {
      return a.priorityRank - b.priorityRank;
    }
    if (a.askedInTranscript !== b.askedInTranscript) {
      return a.askedInTranscript ? 1 : -1;
    }
    if (a.contextBoost !== b.contextBoost) {
      return a.contextBoost ? -1 : 1;
    }
    return a.orderIdx - b.orderIdx;
  });

  return candidates
    .slice(0, Math.min(3, Math.max(0, maxQuestions)))
    .map((item) => ({
      id: item.id,
      fieldKey: item.fieldKey,
      priorityRank: item.priorityRank,
      reasonLabel: item.reasonLabel,
      english: item.english,
      hindi: item.hindi,
      telugu: item.telugu,
      tamil: item.tamil,
      templateLabel: item.templateLabel,
      askedInTranscript: item.askedInTranscript,
    }));
}
