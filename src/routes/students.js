const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const fsPromises = require('fs').promises;
const XLSX = require('xlsx');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { exportStudentsToExcel, importStudentsFromExcel, generateImportTemplate } = require('../utils/excelUtils');
const { generateSchoolDeclaration } = require('../utils/pdfUtils');

const router = express.Router();
const prisma = new PrismaClient();

// Configuração do multer para upload de arquivos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../../uploads/students');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 5 * 1024 * 1024 // 5MB
  },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'photo') {
      // Para fotos: apenas imagens
      if (file.mimetype.startsWith('image/')) {
        cb(null, true);
      } else {
        cb(new Error('Apenas arquivos de imagem são permitidos para foto.'));
      }
    } else if (file.fieldname === 'excel') {
      // Para Excel: apenas .xlsx
      if (file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
        cb(null, true);
      } else {
        cb(new Error('Apenas arquivos .xlsx são permitidos.'));
      }
    } else if (file.fieldname === 'file') {
      // Para importação: múltiplos formatos
      const allowedMimeTypes = [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
        'application/vnd.ms-excel', // .xls
        'text/csv', // .csv
        'application/csv' // .csv (alternativo)
      ];
      
      const allowedExtensions = ['.xlsx', '.xls', '.csv'];
      const fileExtension = path.extname(file.originalname).toLowerCase();
      
      if (allowedMimeTypes.includes(file.mimetype) || allowedExtensions.includes(fileExtension)) {
        cb(null, true);
      } else {
        cb(new Error('Arquivo deve ser uma planilha (.xlsx, .xls ou .csv).'));
      }
    } else {
      cb(new Error('Campo de arquivo não reconhecido.'));
    }
  }
});

/**
 * GET /api/students
 * Listar alunos com filtros e paginação
 */
router.get('/', [
  authenticateToken,
  query('page').optional().isInt({ min: 1 }).withMessage('Página deve ser um número positivo.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limite deve ser entre 1 e 100.'),
  query('search').optional().isLength({ min: 1 }).withMessage('Busca deve ter pelo menos 1 caractere.'),
  query('classId').optional().isUUID().withMessage('ID da turma inválido.'),
  query('status').optional().isIn(['ACTIVE', 'INACTIVE', 'GRADUATED', 'TRANSFERRED']).withMessage('Status inválido.'),
  query('shift').optional().isIn(['manhã', 'tarde', 'noite']).withMessage('Turno inválido.'),
  query('teacherId').optional().isUUID().withMessage('ID do professor inválido.'),
  query('motherName').optional().isLength({ min: 1 }).withMessage('Nome da mãe deve ter pelo menos 1 caractere.'),
  query('fatherName').optional().isLength({ min: 1 }).withMessage('Nome do pai deve ter pelo menos 1 caractere.'),
  query('birthDateFrom').optional().isISO8601().withMessage('Data de nascimento inicial inválida.'),
  query('birthDateTo').optional().isISO8601().withMessage('Data de nascimento final inválida.')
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
      search,
      classId,
      status,
      shift,
      teacherId,
      motherName,
      fatherName,
      birthDateFrom,
      birthDateTo
    } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    // Construir filtros
    const where = {};
    
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { enrollment: { contains: search, mode: 'insensitive' } }
      ];
    }
    
    if (status) {
      where.status = status;
    }
    
    // Filtro por nome da mãe
    if (motherName) {
      where.motherName = { contains: motherName, mode: 'insensitive' };
    }

    // Filtro por nome do pai
    if (fatherName) {
      where.fatherName = { contains: fatherName, mode: 'insensitive' };
    }

    // Filtro por data de nascimento
    if (birthDateFrom || birthDateTo) {
      where.birthDate = {};
      if (birthDateFrom) {
        where.birthDate.gte = new Date(birthDateFrom);
      }
      if (birthDateTo) {
        where.birthDate.lte = new Date(birthDateTo);
      }
    }
    
    // Filtros relacionados a matrícula/turma
    if (classId || shift || teacherId) {
      where.enrollments = {
        some: {
          status: 'ACTIVE',
          ...(classId && { classId }),
          ...(shift || teacherId) && {
            class: {
              ...(shift && { shift }),
              ...(teacherId && { teacherId })
            }
          }
        }
      };
    }

    // Buscar alunos
    const [students, total] = await Promise.all([
      prisma.student.findMany({
        where,
        skip,
        take,
        include: {
          enrollments: {
            where: { status: 'ACTIVE' },
            include: {
              class: {
                select: {
                  id: true,
                  name: true,
                  year: true,
                  semester: true
                }
              }
            }
          },
          _count: {
            select: {
              declarations: true
            }
          }
        },
        orderBy: { name: 'asc' }
      }),
      prisma.student.count({ where })
    ]);

    const totalPages = Math.ceil(total / take);

    res.json({
      students,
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
    console.error('Erro ao listar alunos:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/students/:id
 * Obter aluno por ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const student = await prisma.student.findUnique({
      where: { id },
      include: {
        enrollments: {
          include: {
            class: {
              include: {
                teacher: {
                  select: {
                    id: true,
                    name: true,
                    email: true
                  }
                }
              }
            }
          }
        },
        declarations: {
          orderBy: { createdAt: 'desc' },
          take: 10
        }
      }
    });

    if (!student) {
      return res.status(404).json({
        error: 'Aluno não encontrado.'
      });
    }

    res.json({ student });
  } catch (error) {
    console.error('Erro ao buscar aluno:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/students
 * Criar novo aluno
 */
router.post('/', [
  authenticateToken,
  requireAdmin,
  upload.single('photo'),
  body('name').isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('email').optional().isEmail().normalizeEmail().withMessage('Email inválido.'),
  body('phone').optional().isLength({ min: 10 }).withMessage('Telefone inválido.'),
  body('birthDate').optional().isISO8601().withMessage('Data de nascimento inválida.'),
  body('enrollment').isLength({ min: 1 }).withMessage('Matrícula é obrigatória.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'GRADUATED', 'TRANSFERRED']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const {
      name,
      email,
      phone,
      birthDate,
      address,
      enrollment,
      status = 'ACTIVE'
    } = req.body;

    // Verificar se matrícula já existe
    const existingStudent = await prisma.student.findUnique({
      where: { enrollment }
    });

    if (existingStudent) {
      return res.status(400).json({
        error: 'Matrícula já está em uso.'
      });
    }

    // Verificar se email já existe (se fornecido)
    if (email) {
      const existingEmail = await prisma.student.findUnique({
        where: { email }
      });

      if (existingEmail) {
        return res.status(400).json({
          error: 'Email já está em uso.'
        });
      }
    }

    // Preparar dados do aluno
    const studentData = {
      name,
      email: email || null,
      phone: phone || null,
      birthDate: birthDate ? new Date(birthDate) : null,
      address: address || null,
      enrollment,
      status,
      photoUrl: req.file ? `/uploads/students/${req.file.filename}` : null
    };

    // Criar aluno
    const student = await prisma.student.create({
      data: studentData,
      include: {
        enrollments: {
          include: {
            class: true
          }
        }
      }
    });

    res.status(201).json({
      message: 'Aluno criado com sucesso.',
      student
    });
  } catch (error) {
    console.error('Erro ao criar aluno:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * PUT /api/students/:id
 * Atualizar aluno
 */
router.put('/:id', [
  authenticateToken,
  requireAdmin,
  upload.single('photo'),
  body('name').optional().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('email').optional().isEmail().normalizeEmail().withMessage('Email inválido.'),
  body('phone').optional().isLength({ min: 10 }).withMessage('Telefone inválido.'),
  body('birthDate').optional().isISO8601().withMessage('Data de nascimento inválida.'),
  body('enrollment').optional().isLength({ min: 1 }).withMessage('Matrícula inválida.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'GRADUATED', 'TRANSFERRED']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { id } = req.params;
    const {
      name,
      email,
      phone,
      birthDate,
      address,
      enrollment,
      status
    } = req.body;

    // Verificar se aluno existe
    const existingStudent = await prisma.student.findUnique({
      where: { id }
    });

    if (!existingStudent) {
      return res.status(404).json({
        error: 'Aluno não encontrado.'
      });
    }

    // Verificar conflitos de matrícula e email
    if (enrollment && enrollment !== existingStudent.enrollment) {
      const enrollmentConflict = await prisma.student.findUnique({
        where: { enrollment }
      });

      if (enrollmentConflict) {
        return res.status(400).json({
          error: 'Matrícula já está em uso.'
        });
      }
    }

    if (email && email !== existingStudent.email) {
      const emailConflict = await prisma.student.findUnique({
        where: { email }
      });

      if (emailConflict) {
        return res.status(400).json({
          error: 'Email já está em uso.'
        });
      }
    }

    // Preparar dados de atualização
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (email !== undefined) updateData.email = email || null;
    if (phone !== undefined) updateData.phone = phone || null;
    if (birthDate !== undefined) updateData.birthDate = birthDate ? new Date(birthDate) : null;
    if (address !== undefined) updateData.address = address || null;
    if (enrollment !== undefined) updateData.enrollment = enrollment;
    if (status !== undefined) updateData.status = status;
    if (req.file) updateData.photoUrl = `/uploads/students/${req.file.filename}`;

    // Atualizar aluno
    const student = await prisma.student.update({
      where: { id },
      data: updateData,
      include: {
        enrollments: {
          include: {
            class: true
          }
        }
      }
    });

    res.json({
      message: 'Aluno atualizado com sucesso.',
      student
    });
  } catch (error) {
    console.error('Erro ao atualizar aluno:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * DELETE /api/students/:id
 * Excluir aluno
 */
router.delete('/:id', [authenticateToken, requireAdmin], async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar se aluno existe
    const student = await prisma.student.findUnique({
      where: { id },
      include: {
        enrollments: true,
        declarations: true
      }
    });

    if (!student) {
      return res.status(404).json({
        error: 'Aluno não encontrado.'
      });
    }

    // Excluir aluno (cascade irá remover enrollments e declarations)
    await prisma.student.delete({
      where: { id }
    });

    // Remover foto se existir
    if (student.photoUrl) {
      const photoPath = path.join(__dirname, '../../', student.photoUrl);
      if (fs.existsSync(photoPath)) {
        fs.unlinkSync(photoPath);
      }
    }

    res.json({
      message: 'Aluno excluído com sucesso.'
    });
  } catch (error) {
    console.error('Erro ao excluir aluno:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/students/export
 * Exportar alunos para Excel
 */
router.get('/export', [
  authenticateToken,
  requireAdmin,
  query('search').optional().isLength({ min: 1 }).withMessage('Busca deve ter pelo menos 1 caractere.'),
  query('status').optional().isIn(['ACTIVE', 'INACTIVE', 'GRADUATED', 'DROPPED']).withMessage('Status inválido.'),
  query('classId').optional().isUUID().withMessage('ID da turma inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Parâmetros inválidos.',
        details: errors.array()
      });
    }

    const { search, status, classId } = req.query;
    
    // Preparar filtros
    const filters = {};
    if (search) filters.search = search;
    if (status) filters.status = status;
    if (classId) filters.classId = classId;

    // Gerar Excel
    const excelBuffer = await exportStudentsToExcel(filters);
    
    // Definir nome do arquivo
    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
    const fileName = `alunos_${timestamp}.xlsx`;
    
    // Configurar headers para download
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', excelBuffer.length);
    
    // Enviar arquivo
    res.send(excelBuffer);
  } catch (error) {
    console.error('Erro ao exportar alunos:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/students/import
 * Importar alunos do Excel
 */
router.post('/import', [
  authenticateToken,
  requireAdmin,
  upload.single('file'),
  body('updateExisting').optional().isBoolean().withMessage('updateExisting deve ser boolean.'),
  body('skipErrors').optional().isBoolean().withMessage('skipErrors deve ser boolean.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: 'Arquivo Excel é obrigatório.'
      });
    }

    // Verificar tipo do arquivo
    const allowedMimeTypes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
      'application/vnd.ms-excel', // .xls
      'text/csv', // .csv
      'application/csv' // .csv (alternativo)
    ];
    
    const allowedExtensions = ['.xlsx', '.xls', '.csv'];
    const fileExtension = path.extname(req.file.originalname).toLowerCase();
    
    if (!allowedMimeTypes.includes(req.file.mimetype) && !allowedExtensions.includes(fileExtension)) {
      // Remover arquivo inválido
      await fsPromises.unlink(req.file.path).catch(() => {});
       return res.status(400).json({
         error: 'Arquivo deve ser uma planilha (.xlsx, .xls ou .csv).'
       });
    }

    try {
      // Ler arquivo
      const fileBuffer = await fsPromises.readFile(req.file.path);
      
      // Opções de importação
      const options = {
        updateExisting: req.body.updateExisting === 'true' || req.body.updateExisting === true,
        skipErrors: req.body.skipErrors !== 'false' && req.body.skipErrors !== false
      };

      // Importar alunos
      const result = await importStudentsFromExcel(fileBuffer, req.file.originalname, options);
      
      // Remover arquivo temporário
      await fsPromises.unlink(req.file.path).catch(() => {});
      
      res.json({
        message: 'Importação concluída.',
        result
      });
    } catch (importError) {
      // Remover arquivo temporário em caso de erro
      await fsPromises.unlink(req.file.path).catch(() => {});
      throw importError;
    }
  } catch (error) {
    console.error('Erro ao importar alunos:', error);
    console.error('Stack trace:', error.stack);
    res.status(500).json({
      error: error.message || 'Erro interno do servidor.',
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

/**
 * GET /api/students/import/template
 * Baixar template Excel para importação
 */
router.get('/import/template', [authenticateToken, requireAdmin], async (req, res) => {
  try {
    // Gerar template
    const templateBuffer = generateImportTemplate();
    
    // Configurar headers para download
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="template_importacao_alunos.xlsx"');
    res.setHeader('Content-Length', templateBuffer.length);
    
    // Enviar template
    res.send(templateBuffer);
  } catch (error) {
    console.error('Erro ao gerar template:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/students/:id/declaration
 * Gerar declaração de escolaridade para um aluno
 */
router.get('/:id/declaration', [authenticateToken], async (req, res) => {
  try {
    const studentId = req.params.id;
    
    if (!studentId || typeof studentId !== 'string') {
      return res.status(400).json({
        error: 'ID do aluno inválido.'
      });
    }
    
    // Buscar dados do aluno com matrícula ativa
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: {
        enrollments: {
          where: { status: 'ACTIVE' },
          include: {
            class: true
          },
          orderBy: { createdAt: 'desc' },
          take: 1
        }
      }
    });
    
    if (!student) {
      return res.status(404).json({
        error: 'Aluno não encontrado.'
      });
    }
    
    if (student.enrollments.length === 0) {
      return res.status(400).json({
        error: 'Aluno não possui matrícula ativa.'
      });
    }
    
    const enrollment = student.enrollments[0];
    
    // Dados da escola (configuráveis)
    const schoolData = {
      name: process.env.SCHOOL_NAME || 'ESCOLA MUNICIPAL',
      address: process.env.SCHOOL_ADDRESS || 'Endereço da Escola',
      city: process.env.SCHOOL_CITY || 'Cidade',
      state: process.env.SCHOOL_STATE || 'Estado',
      zipCode: process.env.SCHOOL_ZIP_CODE || '00000-000',
      phone: process.env.SCHOOL_PHONE || '(00) 0000-0000',
      email: process.env.SCHOOL_EMAIL || 'escola@email.com',
      cnpj: process.env.SCHOOL_CNPJ || '',
      directorName: process.env.SCHOOL_DIRECTOR_NAME || 'Nome do Diretor',
      directorTitle: process.env.SCHOOL_DIRECTOR_TITLE || 'Diretor(a)'
    };
    
    // Dados do aluno
    const studentData = {
      name: student.name,
      cpf: student.cpf,
      rg: student.rg,
      birthDate: student.birthDate,
      fatherName: student.fatherName,
      motherName: student.motherName
    };
    
    // Dados adicionais
    const additionalData = {
      gradeLevel: enrollment.class.name,
      className: enrollment.class.name,
      shift: enrollment.class.shift || 'Manhã',
      schoolYear: enrollment.class.year,
      purpose: req.query.purpose || 'comprovação de escolaridade',
      additionalInfo: req.query.additionalInfo || ''
    };
    
    // Gerar PDF
    const pdfBuffer = await generateSchoolDeclaration(studentData, schoolData, additionalData);
    
    // Configurar headers para download
    const fileName = `declaracao_escolaridade_${student.name.replace(/\s+/g, '_')}_${Date.now()}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    
    // Enviar PDF
    res.send(pdfBuffer);
    
  } catch (error) {
    console.error('Erro ao gerar declaração:', error);
    res.status(500).json({
      error: 'Erro interno do servidor ao gerar declaração.'
    });
  }
});

/**
 * POST /api/students/declaration/batch
 * Gerar declarações em lote para múltiplos alunos
 */
router.post('/declaration/batch', [
  authenticateToken,
  requireAdmin,
  body('studentIds').isArray().withMessage('Lista de IDs de alunos é obrigatória'),
  body('studentIds.*').isInt().withMessage('IDs devem ser números inteiros'),
  body('purpose').optional().isString().withMessage('Finalidade deve ser texto'),
  body('additionalInfo').optional().isString().withMessage('Informações adicionais devem ser texto')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }
    
    const { studentIds, purpose, additionalInfo } = req.body;
    
    if (studentIds.length === 0) {
      return res.status(400).json({
        error: 'Lista de alunos não pode estar vazia.'
      });
    }
    
    if (studentIds.length > 50) {
      return res.status(400).json({
        error: 'Máximo de 50 alunos por lote.'
      });
    }
    
    // Buscar alunos
    const students = await prisma.student.findMany({
      where: {
        id: { in: studentIds }
      },
      include: {
        enrollments: {
          where: { status: 'ACTIVE' },
          include: {
            class: {
              include: {
                grade: true
              }
            }
          },
          orderBy: { createdAt: 'desc' },
          take: 1
        }
      }
    });
    
    if (students.length === 0) {
      return res.status(404).json({
        error: 'Nenhum aluno encontrado.'
      });
    }
    
    // Filtrar alunos com matrícula ativa
    const validStudents = students.filter(student => student.enrollments.length > 0);
    
    if (validStudents.length === 0) {
      return res.status(400).json({
        error: 'Nenhum aluno possui matrícula ativa.'
      });
    }
    
    const results = [];
    
    for (const student of validStudents) {
      try {
        const enrollment = student.enrollments[0];
        
        // Dados da escola
        const schoolData = {
          name: process.env.SCHOOL_NAME || 'ESCOLA MUNICIPAL',
          address: process.env.SCHOOL_ADDRESS || 'Endereço da Escola',
          city: process.env.SCHOOL_CITY || 'Cidade',
          state: process.env.SCHOOL_STATE || 'Estado',
          zipCode: process.env.SCHOOL_ZIP_CODE || '00000-000',
          phone: process.env.SCHOOL_PHONE || '(00) 0000-0000',
          email: process.env.SCHOOL_EMAIL || 'escola@email.com',
          cnpj: process.env.SCHOOL_CNPJ || '',
          directorName: process.env.SCHOOL_DIRECTOR_NAME || 'Nome do Diretor',
          directorTitle: process.env.SCHOOL_DIRECTOR_TITLE || 'Diretor(a)'
        };
        
        // Dados do aluno
        const studentData = {
          name: student.name,
          cpf: student.cpf,
          rg: student.rg,
          birthDate: student.birthDate,
          fatherName: student.fatherName,
          motherName: student.motherName
        };
        
        // Dados adicionais
        const additionalData = {
          gradeLevel: enrollment.class.grade.name,
          className: enrollment.class.name,
          shift: enrollment.class.shift,
          schoolYear: enrollment.year,
          purpose: purpose || 'comprovação de escolaridade',
          additionalInfo: additionalInfo || ''
        };
        
        // Gerar PDF
        const pdfBuffer = await generateSchoolDeclaration(studentData, schoolData, additionalData);
        
        results.push({
          studentId: student.id,
          studentName: student.name,
          success: true,
          pdf: pdfBuffer.toString('base64')
        });
        
      } catch (error) {
        console.error(`Erro ao gerar declaração para aluno ${student.id}:`, error);
        results.push({
          studentId: student.id,
          studentName: student.name,
          success: false,
          error: error.message
        });
      }
    }
    
    res.json({
      message: 'Processamento concluído.',
      total: validStudents.length,
      successful: results.filter(r => r.success).length,
      failed: results.filter(r => !r.success).length,
      results
    });
    
  } catch (error) {
    console.error('Erro ao gerar declarações em lote:', error);
    res.status(500).json({
      error: 'Erro interno do servidor ao gerar declarações.'
    });
  }
});

module.exports = router;