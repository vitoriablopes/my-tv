/*
  MY TV — ajustes gerais
  A grade padrão fica em canais.json. Cada pessoa pode personalizar a própria grade pelo app
  (em "Canais"); a personalização fica no aparelho, ou na conta, se a pessoa entrar.
*/
window.MYTV_CONFIG = {
  // Chave da YouTube Data API v3 (veja o LEIAME.md). Com ela aqui, qualquer pessoa assiste sem configurar nada.
  chaveApi: "",

  // Login: o mesmo projeto Firebase da Oficina e do Ateliê (atelier-cebcb).
  // Deixando vazio, o app funciona normalmente, só sem o botão "Entrar".
  firebase: {
    apiKey: "AIzaSyDj0nsWXY3zG9CrdLOG5VReQj2CKGnInuM",
    authDomain: "atelier-cebcb.firebaseapp.com",
    projectId: "atelier-cebcb",
    storageBucket: "atelier-cebcb.firebasestorage.app",
    messagingSenderId: "324527598482",
    appId: "1:324527598482:web:54751bf28e81f2950a2f4b",
  },

  // Jeitos de entrar que aparecem (precisam estar ativados no Firebase → Authentication → Sign-in method).
  metodosLogin: ["google", "email"],

  // Onde fica o documento de cada pessoa no Firestore. Fica dentro de usuarios/{uid}, que as regras
  // da Oficina/Ateliê já liberam só para a própria pessoa, então não precisa mexer nas regras.
  caminhoFirestore: "usuarios/{uid}/mytv/dados",

  // Fuso usado para "virar a semana" da grade (Brasília = -3).
  fusoHorario: -3,

  // País, para pular vídeos bloqueados por região.
  pais: "BR",

  // Quantos vídeos (os mais recentes) entram na grade, por criador.
  videosPorCriador: 80,

  // Filtros de duração, em segundos.
  duracaoMinima: 181,    // pula Shorts
  duracaoMaxima: 14400,  // pula lives de mais de 4 h
};
