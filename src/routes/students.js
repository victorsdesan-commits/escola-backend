const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { exportStudentsToExcel, importStudentsFromExcel, generateImportTemplate } = require('../utils/excelUtils');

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
  query('status').optional().isIn(['ACTIVE', 'INACTIVE', 'GRADUATED', 'TRANSFERRED']).withMessage('Status inválido.')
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
      status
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
    
    if (classId) {
      where.enrollments = {
        some: {
          classId,
          status: 'ACTIVE'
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
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel'
    ];
    
    if (!allowedMimeTypes.includes(req.file.mimetype)) {
      // Remover arquivo inválido
       await fs.unlink(req.file.path).catch(() => {});
       return res.status(400).json({
         error: 'Arquivo deve ser um Excel (.xlsx ou .xls).'
       });
    }

    try {
      // Ler arquivo
       const fileBuffer = await fs.readFile(req.file.path);
      
      // Opções de importação
      const options = {
        updateExisting: req.body.updateExisting === 'true' || req.body.updateExisting === true,
        skipErrors: req.body.skipErrors !== 'false' && req.body.skipErrors !== false
      };

      // Importar alunos
      const result = await importStudentsFromExcel(fileBuffer, options);
      
      // Remover arquivo temporário
       await fs.unlink(req.file.path).catch(() => {});
      
      res.json({
        message: 'Importação concluída.',
        result
      });
    } catch (importError) {
      // Remover arquivo temporário em caso de erro
       await fs.unlink(req.file.path).catch(() => {});
      throw importError;
    }
  } catch (error) {
    console.error('Erro ao importar alunos:', error);
    res.status(500).json({
      error: error.message || 'Erro interno do servidor.'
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

module.exports = router;