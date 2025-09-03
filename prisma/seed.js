const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Iniciando seed do banco de dados...');

  // Criar usuário admin
  const hashedPassword = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'admin123', 10);
  
  const admin = await prisma.user.upsert({
    where: { email: process.env.ADMIN_EMAIL || 'admin@escola.com' },
    update: {},
    create: {
      email: process.env.ADMIN_EMAIL || 'admin@escola.com',
      password: hashedPassword,
      name: 'Administrador',
      role: 'ADMIN'
    }
  });

  console.log('✅ Usuário admin criado:', admin.email);

  // Criar professores
  const teachers = await Promise.all([
    prisma.teacher.upsert({
      where: { email: 'maria.silva@escola.com' },
      update: {},
      create: {
        name: 'Maria Silva',
        email: 'maria.silva@escola.com',
        phone: '(11) 99999-1111',
        subject: 'Matemática',
        status: 'ACTIVE'
      }
    }),
    prisma.teacher.upsert({
      where: { email: 'joao.santos@escola.com' },
      update: {},
      create: {
        name: 'João Santos',
        email: 'joao.santos@escola.com',
        phone: '(11) 99999-2222',
        subject: 'Português',
        status: 'ACTIVE'
      }
    }),
    prisma.teacher.upsert({
      where: { email: 'ana.costa@escola.com' },
      update: {},
      create: {
        name: 'Ana Costa',
        email: 'ana.costa@escola.com',
        phone: '(11) 99999-3333',
        subject: 'História',
        status: 'ACTIVE'
      }
    })
  ]);

  console.log('✅ Professores criados:', teachers.length);

  // Criar turmas
  const classes = await Promise.all([
    prisma.class.upsert({
      where: { id: 'class-1' },
      update: {},
      create: {
        id: 'class-1',
        name: '1º Ano A',
        description: 'Turma do primeiro ano - manhã',
        year: 2024,
        semester: 1,
        maxStudents: 30,
        teacherId: teachers[0].id,
        status: 'ACTIVE'
      }
    }),
    prisma.class.upsert({
      where: { id: 'class-2' },
      update: {},
      create: {
        id: 'class-2',
        name: '2º Ano B',
        description: 'Turma do segundo ano - tarde',
        year: 2024,
        semester: 1,
        maxStudents: 25,
        teacherId: teachers[1].id,
        status: 'ACTIVE'
      }
    }),
    prisma.class.upsert({
      where: { id: 'class-3' },
      update: {},
      create: {
        id: 'class-3',
        name: '3º Ano C',
        description: 'Turma do terceiro ano - manhã',
        year: 2024,
        semester: 1,
        maxStudents: 28,
        teacherId: teachers[2].id,
        status: 'ACTIVE'
      }
    })
  ]);

  console.log('✅ Turmas criadas:', classes.length);

  // Criar alunos
  const students = await Promise.all([
    prisma.student.upsert({
      where: { enrollment: '2024001' },
      update: {},
      create: {
        name: 'Pedro Oliveira',
        email: 'pedro.oliveira@email.com',
        phone: '(11) 98888-1111',
        birthDate: new Date('2010-03-15'),
        address: 'Rua das Flores, 123 - São Paulo/SP',
        enrollment: '2024001',
        status: 'ACTIVE'
      }
    }),
    prisma.student.upsert({
      where: { enrollment: '2024002' },
      update: {},
      create: {
        name: 'Carla Mendes',
        email: 'carla.mendes@email.com',
        phone: '(11) 98888-2222',
        birthDate: new Date('2009-07-22'),
        address: 'Av. Paulista, 456 - São Paulo/SP',
        enrollment: '2024002',
        status: 'ACTIVE'
      }
    }),
    prisma.student.upsert({
      where: { enrollment: '2024003' },
      update: {},
      create: {
        name: 'Lucas Ferreira',
        email: 'lucas.ferreira@email.com',
        phone: '(11) 98888-3333',
        birthDate: new Date('2008-11-08'),
        address: 'Rua Augusta, 789 - São Paulo/SP',
        enrollment: '2024003',
        status: 'ACTIVE'
      }
    }),
    prisma.student.upsert({
      where: { enrollment: '2024004' },
      update: {},
      create: {
        name: 'Beatriz Lima',
        email: 'beatriz.lima@email.com',
        phone: '(11) 98888-4444',
        birthDate: new Date('2010-01-30'),
        address: 'Rua da Consolação, 321 - São Paulo/SP',
        enrollment: '2024004',
        status: 'ACTIVE'
      }
    }),
    prisma.student.upsert({
      where: { enrollment: '2024005' },
      update: {},
      create: {
        name: 'Rafael Souza',
        email: 'rafael.souza@email.com',
        phone: '(11) 98888-5555',
        birthDate: new Date('2009-05-12'),
        address: 'Rua Liberdade, 654 - São Paulo/SP',
        enrollment: '2024005',
        status: 'ACTIVE'
      }
    })
  ]);

  console.log('✅ Alunos criados:', students.length);

  // Criar matrículas
  const enrollments = await Promise.all([
    prisma.enrollment.upsert({
      where: { studentId_classId: { studentId: students[0].id, classId: classes[0].id } },
      update: {},
      create: {
        studentId: students[0].id,
        classId: classes[0].id,
        status: 'ACTIVE'
      }
    }),
    prisma.enrollment.upsert({
      where: { studentId_classId: { studentId: students[1].id, classId: classes[0].id } },
      update: {},
      create: {
        studentId: students[1].id,
        classId: classes[0].id,
        status: 'ACTIVE'
      }
    }),
    prisma.enrollment.upsert({
      where: { studentId_classId: { studentId: students[2].id, classId: classes[1].id } },
      update: {},
      create: {
        studentId: students[2].id,
        classId: classes[1].id,
        status: 'ACTIVE'
      }
    }),
    prisma.enrollment.upsert({
      where: { studentId_classId: { studentId: students[3].id, classId: classes[1].id } },
      update: {},
      create: {
        studentId: students[3].id,
        classId: classes[1].id,
        status: 'ACTIVE'
      }
    }),
    prisma.enrollment.upsert({
      where: { studentId_classId: { studentId: students[4].id, classId: classes[2].id } },
      update: {},
      create: {
        studentId: students[4].id,
        classId: classes[2].id,
        status: 'ACTIVE'
      }
    })
  ]);

  console.log('✅ Matrículas criadas:', enrollments.length);

  console.log('🎉 Seed concluído com sucesso!');
}

main()
  .catch((e) => {
    console.error('❌ Erro durante o seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });