const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const puppeteer = require('puppeteer');
const handlebars = require('handlebars');
const fs = require('fs').promises;
const path = require('path');

const router = express.Router();
const prisma = new PrismaClient();

// Templates HTML para diferentes tipos de declaração
const templates = {
  enrollment: `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Declaração de Escolaridade</title>
        <style>

            .logo-container {
                margin-bottom: 20px;
                text-align: left;
            }
            .logo {
                width: 250px;
                height: auto;
            }
            .header {
                text-align: center;
                margin-bottom: 30px;
            }
            .school-name {
                font-size: 16pt;
                font-weight: bold;
                margin-bottom: 5px;
            }
            .school-info {
                font-size: 10pt;
                margin-bottom: 3px;
            }
            .date {
                text-align: right;
                margin: 20px 0;
                font-size: 12pt;
            }
            .document-title {
                font-size: 14pt;
                font-weight: bold;
                margin: 30px 0;
                text-align: center;
            }
            .content {
                text-align: justify;
                margin: 30px 0;
                font-size: 12pt;
                line-height: 1.8;
            }
            .signature {
                margin-top: 160px;
                text-align: center;
            }
            .signature-line {
                border-top: 1px solid #000;
                width: 300px;
                margin: 0 auto;
                padding-top: 10px;
                font-size: 10pt;
            }
            .footer {
                position: absolute;
                bottom: -20px;
                left: 40px;
                right: 40px;
                text-align: center;
                font-size: 9pt;
                line-height: 1.4;
            }
            body {
                font-family: Arial, sans-serif;
                margin: 40px;
                line-height: 1.6;
                font-size: 12pt;
                position: relative;
                min-height: calc(100vh - 80px);
            }
        </style>
    </head>
    <body>
        <div class="logo-container">
            <img src="data:image/png;base64,{{logoBase64}}" alt="Logo da Prefeitura de Niterói" class="logo" />
        </div>
        
        <div class="header">
            <div class="school-name">ESCOLA MUNICIPAL GOVERNADOR ROBERTO SILVEIRA</div>
            <div class="school-info">Decreto de Criação: Decreto nº 6.585/93</div>
            <div class="school-info">INEP: 33056870</div>
        </div>
        
        <div class="date">
            {{city}}, {{currentDate}}
        </div>
        
        <div class="document-title">
            DECLARAÇÃO DE ESCOLARIDADE
        </div>
        
        <div class="content">
            <p>Declaro para fins de comprovação que <strong>{{student.name}}</strong>, nascido (a) em <strong>{{student.birthDate}}</strong>, filho (a) de <strong>{{student.fatherName}}</strong> e de <strong>{{student.motherName}}</strong>, está matriculado (a) no <strong>{{class.year}}º ano</strong> <strong>{{class.name}}</strong>, no turno da <strong>{{class.shift}}</strong> nesta Unidade Escolar no Ano Letivo de {{currentYear}}.</p>
        </div>
        
        <div class="signature">
            <div class="signature-line">
                DIRETOR (A) OU SECRETÁRIO (A)
            </div>
        </div>
        
        <div class="footer">
            <div>Loteamento Bento Pestana, s/nº Bairro: Morro do Castro</div>
            <div>Tel.: 3714-8528 (fax) ou 3714-8529</div>
        </div>
    </body>
    </html>
  `,
  
  attendance: `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Declaração de Frequência</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                margin: 40px;
                line-height: 1.6;
            }
            .header {
                text-align: center;
                margin-bottom: 40px;
            }
            .school-name {
                font-size: 24px;
                font-weight: bold;
                margin-bottom: 10px;
            }
            .document-title {
                font-size: 18px;
                font-weight: bold;
                margin: 30px 0;
                text-align: center;
            }
            .content {
                text-align: justify;
                margin: 30px 0;
            }
            .student-info {
                margin: 20px 0;
                padding: 15px;
                border: 1px solid #ddd;
                background-color: #f9f9f9;
            }
            .footer {
                margin-top: 60px;
                text-align: center;
            }
            .signature {
                margin-top: 80px;
                text-align: center;
            }
            .signature-line {
                border-top: 1px solid #000;
                width: 300px;
                margin: 0 auto;
                padding-top: 10px;
            }
        </style>
    </head>
    <body>
        <div class="header">
            <div class="school-name">{{schoolName}}</div>
            <div>{{schoolAddress}}</div>
            <div>{{schoolContact}}</div>
        </div>
        
        <div class="document-title">
            DECLARAÇÃO DE FREQUÊNCIA
        </div>
        
        <div class="content">
            <p>Declaramos para os devidos fins que o(a) aluno(a) abaixo identificado(a) possui frequência regular nesta instituição de ensino:</p>
            
            <div class="student-info">
                <p><strong>Nome:</strong> {{student.name}}</p>
                <p><strong>Matrícula:</strong> {{student.enrollment}}</p>
                <p><strong>E-mail:</strong> {{student.email}}</p>
                <p><strong>Turma:</strong> {{class.name}}</p>
                <p><strong>Ano/Semestre:</strong> {{class.year}}/{{class.semester}}</p>
                {{#if class.teacher}}<p><strong>Professor(a):</strong> {{class.teacher.name}} - {{class.teacher.subject}}</p>{{/if}}
                <p><strong>Período de Referência:</strong> {{#if extraFields.period}}{{extraFields.period}}{{else}}{{class.year}}/{{class.semester}}{{/if}}</p>
                <p><strong>Frequência:</strong> {{#if extraFields.attendance}}{{extraFields.attendance}}%{{else}}Regular{{/if}}</p>
            </div>
            
            {{#if extraFields}}
            <div class="extra-info">
                {{#each extraFields}}
                {{#unless (eq @key 'period')}}
                {{#unless (eq @key 'attendance')}}
                <p><strong>{{@key}}:</strong> {{this}}</p>
                {{/unless}}
                {{/unless}}
                {{/each}}
            </div>
            {{/if}}
            
            <p>Esta declaração é válida para todos os fins legais.</p>
        </div>
        
        <div class="footer">
            <p>{{city}}, {{currentDate}}</p>
        </div>
        
        <div class="signature">
            <div class="signature-line">
                Secretaria Acadêmica
            </div>
        </div>
    </body>
    </html>
  `,
  
  completion: `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Declaração de Conclusão</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                margin: 40px;
                line-height: 1.6;
            }
            .header {
                text-align: center;
                margin-bottom: 40px;
            }
            .school-name {
                font-size: 24px;
                font-weight: bold;
                margin-bottom: 10px;
            }
            .document-title {
                font-size: 18px;
                font-weight: bold;
                margin: 30px 0;
                text-align: center;
            }
            .content {
                text-align: justify;
                margin: 30px 0;
            }
            .student-info {
                margin: 20px 0;
                padding: 15px;
                border: 1px solid #ddd;
                background-color: #f9f9f9;
            }
            .footer {
                margin-top: 60px;
                text-align: center;
            }
            .signature {
                margin-top: 80px;
                text-align: center;
            }
            .signature-line {
                border-top: 1px solid #000;
                width: 300px;
                margin: 0 auto;
                padding-top: 10px;
            }
        </style>
    </head>
    <body>
        <div class="header">
            <div class="school-name">{{schoolName}}</div>
            <div>{{schoolAddress}}</div>
            <div>{{schoolContact}}</div>
        </div>
        
        <div class="document-title">
            DECLARAÇÃO DE CONCLUSÃO
        </div>
        
        <div class="content">
            <p>Declaramos para os devidos fins que o(a) aluno(a) abaixo identificado(a) concluiu com êxito o curso nesta instituição de ensino:</p>
            
            <div class="student-info">
                <p><strong>Nome:</strong> {{student.name}}</p>
                <p><strong>Matrícula:</strong> {{student.enrollment}}</p>
                <p><strong>E-mail:</strong> {{student.email}}</p>
                <p><strong>Turma:</strong> {{class.name}}</p>
                <p><strong>Ano/Semestre:</strong> {{class.year}}/{{class.semester}}</p>
                {{#if class.teacher}}<p><strong>Professor(a):</strong> {{class.teacher.name}} - {{class.teacher.subject}}</p>{{/if}}
                <p><strong>Data de Conclusão:</strong> {{#if extraFields.completionDate}}{{extraFields.completionDate}}{{else}}{{currentDate}}{{/if}}</p>
                {{#if extraFields.grade}}<p><strong>Nota Final:</strong> {{extraFields.grade}}</p>{{/if}}
            </div>
            
            {{#if extraFields}}
            <div class="extra-info">
                {{#each extraFields}}
                {{#unless (eq @key 'completionDate')}}
                {{#unless (eq @key 'grade')}}
                <p><strong>{{@key}}:</strong> {{this}}</p>
                {{/unless}}
                {{/unless}}
                {{/each}}
            </div>
            {{/if}}
            
            <p>Esta declaração é válida para todos os fins legais.</p>
        </div>
        
        <div class="footer">
            <p>{{city}}, {{currentDate}}</p>
        </div>
        
        <div class="signature">
            <div class="signature-line">
                Secretaria Acadêmica
            </div>
        </div>
    </body>
    </html>
  `
};

// Registrar helpers do Handlebars
handlebars.registerHelper('eq', function(a, b) {
  return a === b;
});

/**
 * POST /api/declarations/generate
 * Gerar declaração em PDF
 */
router.post('/generate', [
  authenticateToken,
  body('studentId').isLength({ min: 20, max: 30 }).withMessage('ID do aluno inválido.'),
  body('template').isIn(['enrollment', 'attendance', 'completion']).withMessage('Template deve ser: enrollment, attendance ou completion.'),
  body('extraFields').optional().isObject().withMessage('Campos extras devem ser um objeto.')
], async (req, res) => {
  try {
    console.log('🔍 Iniciando geração de declaração...');
    console.log('📝 Dados recebidos:', req.body);
    
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      console.log('❌ Erro de validação:', errors.array());
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const {
      studentId,
      template,
      extraFields = {}
    } = req.body;

    console.log('🔍 Buscando dados do aluno:', studentId);
    
    // Buscar dados do aluno e suas matrículas
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: {
        enrollments: {
          include: {
            class: {
              include: {
                teacher: {
                  select: {
                    name: true,
                    subject: true
                  }
                }
              }
            }
          },
          orderBy: {
            enrolledAt: 'desc'
          },
          take: 1
        }
      }
    });

    console.log('👤 Dados do aluno encontrados:', student ? 'Sim' : 'Não');
    
    if (!student) {
      console.log('❌ Aluno não encontrado para ID:', studentId);
      return res.status(404).json({
        error: 'Aluno não encontrado.'
      });
    }

    console.log('📚 Matrículas encontradas:', student.enrollments.length);
    
    // Se não há matrícula, criar dados padrão para a declaração
    let enrollment = null;
    if (student.enrollments.length > 0) {
      enrollment = student.enrollments[0];
    }

    const classData = enrollment ? enrollment.class : null;
    
    console.log('🎓 Dados da matrícula:', enrollment ? {
      enrollmentId: enrollment.id,
      className: classData.name,
      status: enrollment.status
    } : 'Sem matrícula');

    // Carregar logo em base64
    console.log('🖼️ Carregando logo da Prefeitura de Niterói...');
    let logoBase64 = '';
    try {
      const logoPath = path.join(__dirname, '..', 'assets', 'logos', 'logo-prefeitura-niteroi.png');
      const logoBuffer = await fs.readFile(logoPath);
      logoBase64 = logoBuffer.toString('base64');
      console.log('✅ Logo carregada com sucesso, tamanho:', logoBuffer.length, 'bytes');
    } catch (logoError) {
      console.warn('⚠️ Erro ao carregar logo:', logoError.message);
      console.warn('📁 Tentando caminho alternativo...');
      // Fallback: tentar carregar do diretório assets principal
      try {
        const logoPathFallback = path.join(__dirname, '..', 'assets', 'logo-prefeitura-niteroi.png');
        const logoBuffer = await fs.readFile(logoPathFallback);
        logoBase64 = logoBuffer.toString('base64');
        console.log('✅ Logo carregada do caminho alternativo, tamanho:', logoBuffer.length, 'bytes');
      } catch (fallbackError) {
        console.error('❌ Erro ao carregar logo do caminho alternativo:', fallbackError.message);
      }
    }

    // Preparar dados para o template
    const templateData = {
      schoolName: process.env.SCHOOL_NAME || 'Escola Municipal',
      schoolAddress: process.env.SCHOOL_ADDRESS || 'Endereço da Escola',
      schoolContact: process.env.SCHOOL_CONTACT || 'Telefone: (00) 0000-0000',
      city: process.env.SCHOOL_CITY || 'Niterói',
      currentDate: new Date().toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: 'long',
        year: 'numeric'
      }),
      currentYear: new Date().getFullYear(),
      logoBase64: logoBase64,
      student: {
        name: student.name,
        enrollment: student.enrollment,
        email: student.email,
        phone: student.phone,
        birthDate: student.birthDate ? new Date(student.birthDate).toLocaleDateString('pt-BR') : 'Não informado',
        fatherName: student.fatherName || 'Não informado',
        motherName: student.motherName || 'Não informado'
      },
      class: {
        name: classData ? classData.name : 'Não informado',
        year: classData ? classData.year : new Date().getFullYear(),
        semester: classData ? classData.semester : '1º Semestre',
        teacher: classData ? classData.teacher : { name: 'Não informado', subject: 'Não informado' },
        shift: classData ? (classData.shift || 'manhã') : 'manhã'
      },
      enrollmentStatus: enrollment ? {
        'ACTIVE': 'Ativa',
        'INACTIVE': 'Inativa',
        'COMPLETED': 'Concluída',
        'DROPPED': 'Cancelada'
      }[enrollment.status] : 'Não matriculado',
      enrolledAt: enrollment ? enrollment.enrolledAt.toLocaleDateString('pt-BR') : 'Não informado',
      extraFields
    };

    console.log('📄 Preparando template:', template);
    console.log('📊 Dados do template:', JSON.stringify(templateData, null, 2));
    
    // Compilar template
    const templateHtml = templates[template];
    if (!templateHtml) {
      console.log('❌ Template não encontrado:', template);
      console.log('📋 Templates disponíveis:', Object.keys(templates));
      return res.status(400).json({
        error: 'Template não encontrado.'
      });
    }

    console.log('🔧 Compilando template...');
    const compiledTemplate = handlebars.compile(templateHtml);
    const html = compiledTemplate(templateData);
    console.log('✅ Template compilado com sucesso');

    console.log('🚀 Iniciando Puppeteer...');
    // Gerar PDF com Puppeteer
    const browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    console.log('✅ Puppeteer iniciado');
    
    const page = await browser.newPage();
    console.log('📄 Configurando conteúdo da página...');
    await page.setContent(html, { waitUntil: 'networkidle0' });
    
    console.log('🖨️ Gerando PDF...');
    const pdfBuffer = await page.pdf({
      format: 'A4',
      margin: {
        top: '20mm',
        right: '20mm',
        bottom: '20mm',
        left: '20mm'
      },
      printBackground: true
    });
    console.log('✅ PDF gerado com sucesso, tamanho:', pdfBuffer.length, 'bytes');
    
    await browser.close();
    console.log('🔒 Puppeteer fechado');

    console.log('💾 Salvando declaração no banco de dados...');
    // Salvar declaração no banco de dados
    const declaration = await prisma.declaration.create({
      data: {
        studentId,
        type: template.toUpperCase(),
        content: JSON.stringify(templateData),
        issuedBy: req.user.id,
        issuedAt: new Date()
      }
    });
    console.log('✅ Declaração salva no banco, ID:', declaration.id);

    // Definir nome do arquivo
    const fileName = `declaracao_${template}_${student.enrollment}_${Date.now()}.pdf`;
    console.log('📁 Nome do arquivo:', fileName);
    
    // Configurar headers para download
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    
    console.log('📤 Enviando PDF para o cliente...');
    // Enviar PDF
    res.send(pdfBuffer);
    console.log('✅ Declaração enviada com sucesso!');

  } catch (error) {
    console.error('💥 ERRO DETALHADO ao gerar declaração:');
    console.error('📍 Tipo do erro:', error.name);
    console.error('📝 Mensagem:', error.message);
    console.error('📚 Stack trace:', error.stack);
    console.error('🔍 Dados da requisição:', req.body);
    
    // Verificar se é erro específico do Puppeteer
    if (error.message && error.message.includes('puppeteer')) {
      console.error('🤖 Erro específico do Puppeteer detectado');
    }
    
    // Verificar se é erro do Prisma
    if (error.code && error.code.startsWith('P')) {
      console.error('🗄️ Erro específico do Prisma detectado, código:', error.code);
    }
    
    res.status(500).json({
      error: 'Erro interno do servidor.',
      details: process.env.NODE_ENV === 'development' ? {
        message: error.message,
        type: error.name,
        code: error.code
      } : undefined
    });
  }
});

/**
 * GET /api/declarations
 * Listar declarações geradas
 */
router.get('/', [
  authenticateToken,
  query('page').optional().isInt({ min: 1 }).withMessage('Página deve ser um número positivo.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limite deve ser entre 1 e 100.'),
  query('studentId').optional().isLength({ min: 20, max: 30 }).withMessage('ID do aluno inválido.'),
  query('type').optional().isIn(['ENROLLMENT', 'ATTENDANCE', 'COMPLETION']).withMessage('Tipo inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Parâmetros inválidos.',
        details: errors.array()
      });
    }

    const {
      page = 1,
      limit = 10,
      studentId,
      type
    } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    // Construir filtros
    const where = {};
    
    if (studentId) {
      where.studentId = studentId;
    }
    
    if (type) {
      where.type = type;
    }

    // Buscar declarações
    const [declarations, total] = await Promise.all([
      prisma.declaration.findMany({
        where,
        skip,
        take,
        include: {
          student: {
            select: {
              id: true,
              name: true,
              enrollment: true
            }
          }
        },
        orderBy: {
          issuedAt: 'desc'
        }
      }),
      prisma.declaration.count({ where })
    ]);

    const totalPages = Math.ceil(total / take);

    res.json({
      declarations,
      pagination: {
        page: parseInt(page),
        limit: take,
        total,
        totalPages,
        hasNext: parseInt(page) < totalPages,
        hasPrev: parseInt(page) > 1
      }
    });
  } catch (error) {
    console.error('Erro ao listar declarações:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/declarations/:id
 * Obter declaração por ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const declaration = await prisma.declaration.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            enrollment: true,
            email: true
          }
        }
      }
    });

    if (!declaration) {
      return res.status(404).json({
        error: 'Declaração não encontrada.'
      });
    }

    res.json({ declaration });
  } catch (error) {
    console.error('Erro ao buscar declaração:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/declarations/templates/list
 * Listar templates disponíveis
 */
router.get('/templates/list', authenticateToken, async (req, res) => {
  try {
    const availableTemplates = [
      {
        id: 'enrollment',
        name: 'Declaração de Matrícula',
        description: 'Declara que o aluno está matriculado na instituição'
      },
      {
        id: 'attendance',
        name: 'Declaração de Frequência',
        description: 'Declara a frequência do aluno nas aulas'
      },
      {
        id: 'completion',
        name: 'Declaração de Conclusão',
        description: 'Declara que o aluno concluiu o curso'
      }
    ];

    res.json({ templates: availableTemplates });
  } catch (error) {
    console.error('Erro ao listar templates:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

module.exports = router;