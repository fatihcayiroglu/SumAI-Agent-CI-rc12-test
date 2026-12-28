// @ts-check
// Assistant modes. The browser sends a mode name, not free text posing as instructions.
/** @type {Record<string, Record<string, string>>} */
const MODES = {
  tr: {
    genel: 'Soruyu Türkçe, doğrudan ve gerektiği kadar uzunlukta yanıtla. Bilmediğin şeyi bilmediğini söyle.',
    ozet: 'Verilen metnin ana noktalarını Türkçe özetle. Metinde olmayan bilgi ekleme.',
    analiz: 'Verilen konuyu Türkçe incele: önce sonucu, sonra dayanaklarını ve belirsiz kalan noktaları yaz.',
    kod: 'Çalışan kod yaz ve kodu blok içinde ver. Türkçe olarak yalnızca açık olmayan kararları açıkla.',
    tercume: 'Metni istenen dile çevir. Anlamı ve tonu koru; çeviriden başka bir şey yazma.',
  },
  en: {
    genel: 'Answer in English, directly and at the length the question needs. Say so when you do not know.',
    ozet: 'Summarize the main points of the given text in English. Do not add information that is not in it.',
    analiz: 'Examine the given subject in English: first the conclusion, then the support for it and what remains uncertain.',
    kod: 'Write working code and put it in a block. Explain only the decisions that are not obvious, in English.',
    tercume: 'Translate the text into the requested language. Keep its meaning and tone, and write nothing but the translation.',
  },
};
/** @type {Record<string, string>} */
export const TASK_OF_MODE = {genel: 'general', ozet: 'writing', analiz: 'analysis', kod: 'code', tercume: 'writing'};
/** @param {string} lang @param {string} mode */
export const modePrompt = (lang, mode) => MODES[lang][mode];
/** @type {Record<string, Record<string, string>>} */
export const ANSWER_ONLY = {
  tr: {number: 'Yanıt olarak yalnızca sayıyı yaz; başka hiçbir şey ekleme.', 'exact-text': 'Yanıt olarak yalnızca istenen kısa metni yaz; açıklama ekleme.'},
  en: {number: 'Reply with the number only and nothing else.', 'exact-text': 'Reply with the short requested text only, without explanation.'},
};
